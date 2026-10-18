import { useEffect, useState } from 'react'
import { IndianRupee, MessageCircle } from 'lucide-react'
import { api, PharmacyCustomer, Row } from '../../api'
import { useApp } from '../../app/context'
import { DataTable } from '../../app/DataTable'
import { fmtDate, Modal, money } from '../../app/ui'
import { WhatsAppModal } from '../../app/whatsapp'

/** Customers: who buys, what they owe (credit), what they buy regularly; collect dues and send reminders. */
export default function Customers() {
  const [list, setList] = useState<PharmacyCustomer[]>([])
  const [duesOnly, setDuesOnly] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const load = () => api.pharmacyCustomers('', duesOnly).then(setList)
  useEffect(() => { load() }, [duesOnly]) // eslint-disable-line react-hooks/exhaustive-deps
  const totalDue = list.reduce((s, c) => s + Number(c.due), 0)
  return (
    <>
      <DataTable rows={list} rowKey={c => c.id} storageKey="pharmacy-customers" exportName="customers" onRowClick={c => setOpen(c.id)}
        title={<>Customers{totalDue > 0 && <> · {money(totalDue)} due</>}</>}
        toolbar={<label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={duesOnly} onChange={e => setDuesOnly(e.target.checked)} /> Only with dues</label>}
        columns={[
          { key: 'full_name', label: 'Customer', render: c => <><b>{c.full_name}</b><div className="small muted">{c.uhid}</div></> },
          { key: 'phone', label: 'Mobile' },
          { key: 'bills', label: 'Bills', type: 'number' },
          { key: 'spent', label: 'Bought', type: 'money' },
          { key: 'due', label: 'Due', type: 'money', render: c => Number(c.due) > 0 ? <span className="badge warn">{money(Number(c.due))}</span> : <span className="muted">—</span> },
          { key: 'last_visit', label: 'Last visit', type: 'date', render: c => fmtDate(c.last_visit) },
        ]} />
      {open && <CustomerModal id={open} onClose={() => setOpen(null)} onChanged={load} />}
    </>
  )
}

function CustomerModal({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { toast, can, enabled, cfg } = useApp()
  const [d, setD] = useState<Awaited<ReturnType<typeof api.pharmacyCustomer>> | null>(null)
  const [collect, setCollect] = useState<{ amount: number; method: string; ref: string } | null>(null)
  const [wa, setWa] = useState<'due' | 'refill' | null>(null)
  useEffect(() => { api.pharmacyCustomer(id).then(setD) }, [id])
  if (!d) return null
  const c = d.customer as { full_name: string; phone?: string; uhid: string }
  const save = async () => {
    if (!collect || collect.amount <= 0) return toast('Enter the amount received', true)
    try { setD(await api.collectDue(id, collect.amount, collect.method, collect.ref || undefined)); setCollect(null); toast('Payment received'); onChanged() } catch (e) { toast((e as Error).message, true) }
  }
  const regulars = d.regulars as { name: string; times: number; qty: number; last_bought: string }[]
  const canWa = enabled('WAP') && can('WAP', 'edit') && c.phone
  return (
    <Modal title={c.full_name} wide onClose={onClose} footer={<>
      {canWa && Number(d.due) > 0 && <button className="btn secondary" onClick={() => setWa('due')}><MessageCircle size={16} color="#25D366" /> Remind about dues</button>}
      {canWa && regulars.length > 0 && <button className="btn secondary" onClick={() => setWa('refill')}><MessageCircle size={16} color="#25D366" /> Refill reminder</button>}
      {can('PHM', 'edit') && Number(d.due) > 0 && <button className="btn" onClick={() => setCollect({ amount: Number(d.due), method: 'CASH', ref: '' })}><IndianRupee size={16} /> Receive payment</button>}</>}>
      <div className="row small muted" style={{ marginBottom: 10 }}>{c.uhid}{c.phone ? ' · ' + c.phone : ''}{Number(d.due) > 0 && <span className="badge warn" style={{ marginLeft: 8 }}>Due {money(Number(d.due))}</span>}</div>
      <div className="grid g2">
        <div className="card"><div className="card-head"><h3>Bills</h3></div>
          <table className="tbl"><tbody>{(d.bills as { id: number; sale_no: string; sale_at: string; total: number; due: number; returned: number; method: string }[]).map(b => (
            <tr key={b.id}><td><b className="mono">{b.sale_no}</b><div className="small muted">{fmtDate(b.sale_at)} · {b.method}</div></td>
              <td className="right mono">{money(b.total)}{Number(b.due) > 0 && <div className="small" style={{ color: 'var(--warn)' }}>due {money(b.due)}</div>}{Number(b.returned) > 0 && <div className="small muted">returned {money(b.returned)}</div>}</td></tr>))}</tbody></table></div>
        <div className="stack">
          <div className="card"><div className="card-head"><h3>Buys regularly</h3></div>
            <table className="tbl"><tbody>{regulars.map(r => <tr key={r.name}><td><b>{r.name}</b><div className="small muted">{r.times} times · last {fmtDate(r.last_bought)}</div></td><td className="right">{r.qty} units</td></tr>)}
              {regulars.length === 0 && <tr><td className="muted small">Nothing bought twice yet.</td></tr>}</tbody></table></div>
          <div className="card"><div className="card-head"><h3>Payments</h3></div>
            <table className="tbl"><tbody>{(d.payments as (Row & { kind: string; method: string; amount: number; at: string; sale_no?: string })[]).slice(0, 12).map((p, i) => (
              <tr key={i}><td>{p.kind === 'COLLECTION' ? 'Dues paid' : p.kind === 'REFUND' ? 'Refund' : 'At sale'} · {p.method}<div className="small muted">{fmtDate(p.at)}{p.sale_no ? ' · ' + p.sale_no : ''}</div></td><td className="right mono">{money(p.amount)}</td></tr>))}</tbody></table></div>
        </div>
      </div>
      {collect && (
        <Modal title={`Receive payment from ${c.full_name}`} onClose={() => setCollect(null)} footer={<><button className="btn secondary" onClick={() => setCollect(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field">Amount ₹<input type="number" min={0} max={Number(d.due)} value={collect.amount} onChange={e => setCollect({ ...collect, amount: Number(e.target.value) || 0 })} autoFocus /></label>
            <label className="field">Paid by<select value={collect.method} onChange={e => setCollect({ ...collect, method: e.target.value })}>{['CASH', 'UPI', 'CARD'].map(m => <option key={m}>{m}</option>)}</select></label>
            <label className="field full">Reference<input value={collect.ref} onChange={e => setCollect({ ...collect, ref: e.target.value })} /></label>
          </div>
          <div className="small muted">Clears the oldest unpaid bills first.</div>
        </Modal>
      )}
      {wa && <WhatsAppModal key={wa} phone={c.phone} patientId={id} vars={{ name: c.full_name }} onClose={() => setWa(null)}
        text={wa === 'due'
          ? `Hello ${c.full_name}, a gentle reminder from ${cfg['brand.name'] ?? ''}: ${money(Number(d.due))} is pending on your medicine bills. Thank you.`
          : `Hello ${c.full_name}, time to refill ${regulars.map(r => r.name).slice(0, 3).join(', ')}? Reply here and we'll keep it ready. — ${cfg['brand.name'] ?? ''}`} />}
    </Modal>
  )
}
