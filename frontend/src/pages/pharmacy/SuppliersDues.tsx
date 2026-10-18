import { useEffect, useState } from 'react'
import { IndianRupee, Plus } from 'lucide-react'
import { api, Supplier, SupplierDue } from '../../api'
import { useApp } from '../../app/context'
import { DataTable } from '../../app/DataTable'
import { fmtDate, Modal, money, Switch, today } from '../../app/ui'

type Ledger = Awaited<ReturnType<typeof api.supplierLedger>>

/** Suppliers with what we owe them; open one for its bills, payments and returns, and to record a payment. */
export default function SuppliersDues() {
  const { toast, can } = useApp()
  const [dues, setDues] = useState<SupplierDue[]>([])
  const [sups, setSups] = useState<Supplier[]>([])
  const [edit, setEdit] = useState<Supplier | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const load = () => { api.supplierDues().then(setDues); api.suppliers().then(setSups) }
  useEffect(() => { load() }, [])
  const rows = sups.map(s => ({ ...s, ...(dues.find(d => d.id === s.id) ?? { billed: 0, paid: 0, returned: 0, due: 0 }) }))
  const save = async () => { if (!edit?.name.trim()) return toast('Name is required', true); setSups(await api.saveSupplier(edit)); setEdit(null); toast('Supplier saved'); load() }
  const editable = can('PHM', 'edit')
  return (
    <>
      <DataTable rows={rows} rowKey={s => s.id!} storageKey="pharmacy-suppliers" exportName="suppliers" onRowClick={s => setOpen(s.id!)}
        title={<>Suppliers · we owe {money(rows.reduce((s, r) => s + Math.max(0, Number(r.due)), 0))}</>}
        actions={editable && <button className="btn sm" onClick={() => setEdit({ name: '', active: true })}><Plus size={14} /> Add supplier</button>}
        columns={[
          { key: 'name', label: 'Supplier', render: s => <><b>{s.name}</b><div className="small muted">{s.contact ?? ''}{s.phone ? ' · ' + s.phone : ''}</div></> },
          { key: 'gstin', label: 'GSTIN' },
          { key: 'billed', label: 'Billed', type: 'money' },
          { key: 'paid', label: 'Paid', type: 'money' },
          { key: 'returned', label: 'Returned', type: 'money', hidden: true },
          { key: 'due', label: 'Due', type: 'money', render: s => Number(s.due) > 0 ? <span className="badge warn">{money(Number(s.due))}</span> : <span className="badge ok">Settled</span> },
          { key: 'active', label: 'Status', type: 'enum', value: s => s.active ? 'Active' : 'Inactive', hidden: true },
          { key: 'edit', label: '', filterable: false, value: () => '', render: s => editable ? <button className="btn ghost sm" onClick={e => { e.stopPropagation(); setEdit(s) }}>Edit</button> : null },
        ]} />
      {open && <SupplierLedger id={open} onClose={() => setOpen(null)} onChanged={load} />}
      {edit && (
        <Modal title={edit.id ? 'Edit supplier' : 'Add supplier'} onClose={() => setEdit(null)} footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field full">Name<input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} autoFocus /></label>
            <label className="field">Contact person<input value={edit.contact ?? ''} onChange={e => setEdit({ ...edit, contact: e.target.value })} /></label>
            <label className="field">Phone<input value={edit.phone ?? ''} onChange={e => setEdit({ ...edit, phone: e.target.value })} /></label>
            <label className="field">Email<input value={edit.email ?? ''} onChange={e => setEdit({ ...edit, email: e.target.value })} /></label>
            <label className="field">GSTIN<input value={edit.gstin ?? ''} onChange={e => setEdit({ ...edit, gstin: e.target.value })} /></label>
            <label className="field full">Address<input value={edit.address ?? ''} onChange={e => setEdit({ ...edit, address: e.target.value })} /></label>
            {edit.id && <div className="row"><Switch checked={edit.active} onChange={v => setEdit({ ...edit, active: v })} /> Active</div>}
          </div>
        </Modal>
      )}
    </>
  )
}

function SupplierLedger({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { toast, can } = useApp()
  const [l, setL] = useState<Ledger | null>(null)
  const [pay, setPay] = useState<{ amount: number; method: string; ref: string; paidOn: string; invoiceId: number | null } | null>(null)
  useEffect(() => { api.supplierLedger(id).then(setL) }, [id])
  if (!l) return null
  const sup = l.supplier as { name: string; phone?: string; gstin?: string }
  const savePay = async () => {
    if (!pay || pay.amount <= 0) return toast('Enter the amount', true)
    try { setL(await api.paySupplier({ supplierId: id, ...pay }) as Ledger); setPay(null); toast('Payment recorded'); onChanged() } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <Modal title={sup.name} wide onClose={onClose}
      footer={can('PHM', 'edit') ? <button className="btn" onClick={() => setPay({ amount: Math.max(0, Number(l.due ?? 0)), method: 'BANK', ref: '', paidOn: today(), invoiceId: null })}><IndianRupee size={16} /> Record payment</button> : undefined}>
      <div className="grid g4" style={{ marginBottom: 12 }}>
        {[['Billed', l.billed], ['Paid', l.paid], ['Returned', l.returned], ['Due', l.due]].map(([k, v]) => <div key={String(k)} className="card card-pad"><div className="small muted">{String(k)}</div><b style={{ fontSize: 18 }}>{money(Number(v ?? 0))}</b></div>)}
      </div>
      <div className="grid g2">
        <div className="card"><div className="card-head"><h3>Bills</h3></div>
          <table className="tbl"><tbody>{(l.bills as { id: number; entry_no: string; bill_no: string; bill_date: string; total: number; paid: number }[]).map(b => (
            <tr key={b.id}><td><b>{b.bill_no}</b><div className="small muted">{b.entry_no} · {fmtDate(b.bill_date)}</div></td><td className="right mono">{money(b.total)}<div className="small muted">paid {money(b.paid)}</div></td></tr>))}</tbody></table></div>
        <div className="card"><div className="card-head"><h3>Payments & returns</h3></div>
          <table className="tbl"><tbody>
            {(l.payments as { id: number; amount: number; method: string; ref?: string; paid_on: string }[]).map(p => <tr key={'p' + p.id}><td>Payment · {p.method}{p.ref ? ' · ' + p.ref : ''}<div className="small muted">{fmtDate(p.paid_on)}</div></td><td className="right mono">{money(p.amount)}</td></tr>)}
            {(l.returns as { id: number; return_no: string; total: number; reason?: string; at: string }[]).map(r => <tr key={'r' + r.id}><td>Return {r.return_no}{r.reason ? ' · ' + r.reason : ''}<div className="small muted">{fmtDate(r.at)}</div></td><td className="right mono">{money(r.total)}</td></tr>)}
          </tbody></table></div>
      </div>
      {pay && (
        <Modal title={`Pay ${sup.name}`} onClose={() => setPay(null)} footer={<><button className="btn secondary" onClick={() => setPay(null)}>Cancel</button><button className="btn" onClick={savePay}>Save payment</button></>}>
          <div className="form-grid">
            <label className="field">Amount ₹<input type="number" min={0} value={pay.amount} onChange={e => setPay({ ...pay, amount: Number(e.target.value) || 0 })} autoFocus /></label>
            <label className="field">Paid by<select value={pay.method} onChange={e => setPay({ ...pay, method: e.target.value })}>{['BANK', 'CASH', 'UPI', 'CHEQUE'].map(m => <option key={m}>{m}</option>)}</select></label>
            <label className="field">Against bill<select value={pay.invoiceId ?? ''} onChange={e => setPay({ ...pay, invoiceId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">On account</option>{(l.bills as { id: number; bill_no: string; total: number; paid: number }[]).filter(b => Number(b.total) > Number(b.paid)).map(b => <option key={b.id} value={b.id}>{b.bill_no} (due {money(Number(b.total) - Number(b.paid))})</option>)}</select></label>
            <label className="field">Date<input type="date" value={pay.paidOn} onChange={e => setPay({ ...pay, paidOn: e.target.value })} /></label>
            <label className="field full">Reference (cheque / UTR no.)<input value={pay.ref} onChange={e => setPay({ ...pay, ref: e.target.value })} /></label>
          </div>
        </Modal>
      )}
    </Modal>
  )
}
