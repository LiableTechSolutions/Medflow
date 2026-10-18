import { KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, ClipboardCheck, Plus, Save, Search } from 'lucide-react'
import { api, StockCount as Count } from '../../api'
import { useApp } from '../../app/context'
import { DataTable } from '../../app/DataTable'
import { fmtDate, fmtTime, Modal, money } from '../../app/ui'
import { CATEGORIES } from './Medicines'

/** Physical stock count: snapshot → count shelf by shelf (scan to jump) → review differences → apply to stock. */
export default function StockCount() {
  const { can } = useApp()
  const [list, setList] = useState<Count[]>([])
  const [open, setOpen] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const load = () => api.stockCounts().then(setList)
  useEffect(() => { load() }, [])
  return (
    <>
      <DataTable rows={list} rowKey={c => c.id} storageKey="pharmacy-stock-counts" exportName="stock_counts" title="Stock counts" onRowClick={c => setOpen(c.id)}
        actions={can('PHM', 'edit') && <button className="btn sm" onClick={() => setCreating(true)}><Plus size={14} /> Start a stock count</button>}
        emptyText="No stock counts yet. Count all stock, one form or one rack at a time."
        columns={[
          { key: 'count_no', label: 'Count', render: c => <b className="mono">{c.count_no}</b> },
          { key: 'created_at', label: 'Started', type: 'date', render: c => <span className="small">{fmtDate(c.created_at)} {fmtTime(c.created_at)}</span> },
          { key: 'scope', label: 'What' },
          { key: 'progress', label: 'Counted', value: c => `${c.counted ?? 0} / ${c.lines ?? 0}` },
          { key: 'differences', label: 'Differences', type: 'number' },
          { key: 'status', label: 'Status', type: 'enum', render: c => <span className={'badge ' + (c.status === 'APPLIED' ? 'ok' : 'warn')}>{c.status === 'APPLIED' ? 'Applied' : 'Open'}</span> },
          { key: 'created_by', label: 'By', type: 'enum', hidden: true },
        ]} />
      {creating && <NewCount onClose={() => setCreating(false)} onCreated={c => { setCreating(false); setOpen(c.id); load() }} />}
      {open && <CountSheet id={open} onClose={() => { setOpen(null); load() }} />}
    </>
  )
}

function NewCount({ onClose, onCreated }: { onClose: () => void; onCreated: (c: Count) => void }) {
  const { toast } = useApp()
  const [f, setF] = useState({ category: '', rack: '', note: '' })
  const create = async () => { try { onCreated(await api.newStockCount(f)) } catch (e) { toast((e as Error).message, true) } }
  return (
    <Modal title="Start a stock count" onClose={onClose} footer={<><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" onClick={create}>Start</button></>}>
      <div className="form-grid">
        <label className="field">Form<select value={f.category} onChange={e => setF({ ...f, category: e.target.value })}><option value="">All forms</option>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="field">Rack / shelf<input value={f.rack} onChange={e => setF({ ...f, rack: e.target.value })} placeholder="All racks" /></label>
        <label className="field full">Note<input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="e.g. Month-end count" /></label>
      </div>
      <div className="small muted">Today's system stock is noted for every batch. Sales during the count are allowed — they're taken into account when you apply.</div>
    </Modal>
  )
}

function CountSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const { toast, can } = useApp()
  const [c, setC] = useState<Count | null>(null)
  const [vals, setVals] = useState<Record<number, string>>({})
  const [q, setQ] = useState('')
  const [onlyDiff, setOnlyDiff] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const refs = useRef<Record<number, HTMLInputElement | null>>({})
  useEffect(() => { api.stockCount(id).then(x => { setC(x); setVals(Object.fromEntries((x.items ?? []).map(i => [i.item_id, i.counted_qty == null ? '' : String(i.counted_qty)]))) }) }, [id])
  const items = useMemo(() => (c?.items ?? []).filter(i => {
    const v = vals[i.item_id]
    if (onlyDiff && (v === '' || Number(v) === i.system_qty)) return false
    return !q || (i.name + ' ' + (i.batch ?? '') + ' ' + (i.barcode ?? '') + ' ' + i.sku).toLowerCase().includes(q.toLowerCase())
  }), [c, vals, q, onlyDiff])
  if (!c) return null
  const open = c.status === 'OPEN' && can('PHM', 'edit')
  const counted = (c.items ?? []).filter(i => vals[i.item_id] !== '').length
  const diffs = (c.items ?? []).filter(i => vals[i.item_id] !== '' && Number(vals[i.item_id]) !== i.system_qty)
  const diffValue = diffs.reduce((s, i) => s + (Number(vals[i.item_id]) - i.system_qty) * Number(i.unit_price), 0)
  const save = async () => {
    try { setC(await api.saveStockCount(id, Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v === '' ? null : Number(v)])))); toast('Counts saved') } catch (e) { toast((e as Error).message, true) }
  }
  const apply = async () => {
    try { await api.saveStockCount(id, Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v === '' ? null : Number(v)]))); setC(await api.applyStockCount(id)); setConfirm(false); toast('Stock updated from the count') }
    catch (e) { toast((e as Error).message, true) }
  }
  // Scan / type then Enter: jumps to that medicine's count box.
  const jump = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter' && items[0]) { refs.current[items[0].item_id]?.focus(); refs.current[items[0].item_id]?.select() } }
  return (
    <Modal title={`${c.count_no} · ${c.scope}`} wide onClose={onClose}
      footer={open ? <><span className="small" style={{ marginRight: 'auto' }}>Counted {counted} of {c.items?.length} · {diffs.length} differences · value {diffValue >= 0 ? '+' : ''}{money(diffValue)}</span>
        <button className="btn secondary" onClick={save}><Save size={16} /> Save counts</button><button className="btn" disabled={!counted} onClick={() => setConfirm(true)}><ClipboardCheck size={16} /> Apply to stock</button></>
        : <span className="badge ok"><CheckCircle2 size={14} /> Applied {c.applied_at ? fmtDate(c.applied_at) : ''}</span>}>
      <div className="row" style={{ gap: 8, marginBottom: 8 }}>
        <div className="search" style={{ maxWidth: 320 }}><Search size={16} /><input placeholder="Scan barcode or type, Enter jumps to it" value={q} onChange={e => setQ(e.target.value)} onKeyDown={jump} autoFocus={open} /></div>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={onlyDiff} onChange={e => setOnlyDiff(e.target.checked)} /> Only differences</label>
      </div>
      <div className="tbl-wrap" style={{ maxHeight: 440 }}><table className="tbl">
        <thead><tr><th>Rack</th><th>Medicine</th><th>Batch</th><th>Expiry</th><th className="right">System</th><th>On the shelf</th><th className="right">Difference</th></tr></thead>
        <tbody>{items.map(i => {
          const v = vals[i.item_id], d = v === '' || v === undefined ? null : Number(v) - i.system_qty
          return (
            <tr key={i.id}><td>{i.rack ?? '—'}</td><td><b>{i.name}</b></td><td className="mono">{i.batch}</td><td>{fmtDate(i.expiry)}</td><td className="right">{i.system_qty}</td>
              <td><input ref={el => { refs.current[i.item_id] = el }} type="number" min={0} style={{ width: 80 }} disabled={!open} value={v ?? ''} aria-label={`Counted ${i.name}`}
                onChange={e => setVals({ ...vals, [i.item_id]: e.target.value === '' ? '' : String(Math.max(0, Number(e.target.value) || 0)) })} /></td>
              <td className="right">{d == null ? <span className="muted">—</span> : d === 0 ? <span className="badge ok">OK</span> : <span className={'badge ' + (d < 0 ? 'bad' : 'warn')}>{d > 0 ? '+' : ''}{d}</span>}</td></tr>
          )
        })}</tbody>
      </table></div>
      {confirm && (
        <Modal title="Apply the count to stock?" onClose={() => setConfirm(false)} footer={<><button className="btn secondary" onClick={() => setConfirm(false)}>Not yet</button><button className="btn" onClick={apply}>Apply</button></>}>
          <p>{diffs.length} batches will be corrected (value {diffValue >= 0 ? '+' : ''}{money(diffValue)}). Each correction is written to the stock ledger as a COUNT entry. Batches you didn't count stay as they are.</p>
        </Modal>
      )}
    </Modal>
  )
}
