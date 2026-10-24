import { KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, ClipboardList, Keyboard, MessageCircle, Minus, PauseCircle, PlayCircle, Plus, Printer, Receipt, Search, Trash2, X } from 'lucide-react'
import { api, Patient, RxCandidate, Sale, StockItem } from '../../api'
import { useApp } from '../../app/context'
import { Empty, Modal, money } from '../../app/ui'
import { print } from '../../app/printDocs'
import { WhatsAppModal } from '../../app/whatsapp'
import { BillActions } from '../../app/extras'
import { PhoneInput } from '../../app/phone'

/** A medicine = all batches with the same SKU. Stock and price come from batches that are not expired, nearest expiry first. */
export type Med = {
  sku: string; name: string; generic?: string; category: string; packSize: number; schedule: string; rack?: string; gstPct: number; barcode?: string
  mrp: number; stock: number; batches: StockItem[]; nearestExpiry?: string
}

const todayIso = () => new Date().toLocaleDateString('en-CA')

export function groupMeds(items: StockItem[]): Med[] {
  const today = todayIso()
  const by = new Map<string, StockItem[]>()
  items.forEach(i => { if (i.active !== false) by.set(i.sku, [...(by.get(i.sku) ?? []), i]) })
  return [...by.values()].map(rows => {
    const valid = rows.filter(r => r.qty > 0 && (!r.expiry || r.expiry >= today))
      .sort((a, b) => (a.expiry ?? '9999').localeCompare(b.expiry ?? '9999'))
    const f = rows[0]
    return {
      sku: f.sku, name: f.name, generic: f.genericName, category: f.category, packSize: f.packSize || 1, schedule: f.schedule ?? '', rack: f.rack,
      gstPct: Number(f.gstPct ?? 12), barcode: f.barcode, mrp: Number((valid[0] ?? f).mrp), stock: valid.reduce((s, r) => s + r.qty, 0),
      batches: valid, nearestExpiry: valid[0]?.expiry,
    }
  }).sort((a, b) => a.name.localeCompare(b.name))
}

/** "2 strips + 3" for 23 tablets in strips of 10. */
export function packs(units: number, pack: number) {
  if (pack <= 1) return String(units)
  const s = Math.floor(units / pack), l = units % pack
  return s && l ? `${s} × ${pack} + ${l}` : s ? `${s} × ${pack}` : `${l} loose`
}

type Line = { med: Med; qty: number; discountPct: number }
type PayMode = 'CASH' | 'UPI' | 'CARD' | 'CREDIT' | 'SPLIT'
type Held = { at: string; lines: { sku: string; qty: number; discountPct: number }[]; name: string; phone: string; doctor: string; rx: string }
const HELD_KEY = 'medflow.pharmacy.held'
const loadHeld = (): Held[] => { try { return JSON.parse(localStorage.getItem(HELD_KEY) ?? '[]') } catch { return [] } }
const saveHeld = (h: Held[]) => { try { localStorage.setItem(HELD_KEY, JSON.stringify(h)) } catch { /* private window */ } }
const needsDoctor = (s: string) => s === 'H' || s === 'H1' || s === 'X'

/** Counter billing: search or scan, quantities in strips or loose, GST-inclusive MRP, split / credit payment, hold & resume. */
export default function PharmacyBilling({ preload, onDone }: { preload: RxCandidate | null; onDone: () => void }) {
  const { toast, cfg } = useApp()
  const [stock, setStock] = useState<StockItem[]>([])
  const meds = useMemo(() => groupMeds(stock), [stock])
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)
  const [lines, setLines] = useState<Line[]>([])
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const nameRef = useRef(name)
  nameRef.current = name
  const [patient, setPatient] = useState<Patient | null>(null)
  const [found, setFound] = useState<Patient[]>([])
  const [doctor, setDoctor] = useState('')
  const [rxRef, setRxRef] = useState('')
  const [encounterId, setEncounterId] = useState<number | undefined>()
  const [billDisc, setBillDisc] = useState(0)
  const [mode, setMode] = useState<PayMode>('CASH')
  const [cashIn, setCashIn] = useState<number | ''>('')
  const [split, setSplit] = useState({ CASH: 0, UPI: 0, CARD: 0 })
  const [held, setHeld] = useState<Held[]>(loadHeld)
  const [subsFor, setSubsFor] = useState<Line | null>(null)
  const [subs, setSubs] = useState<StockItem[]>([])
  const [done, setDone] = useState<{ sale: Sale; change: number } | null>(null)
  const [wa, setWa] = useState<Sale | null>(null)
  const [busy, setBusy] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const reload = () => api.inventory().then(setStock)
  useEffect(() => { reload() }, [])
  // A prescription from OPD: the patient, the doctor and the matched medicines are filled in.
  useEffect(() => {
    if (!preload || !stock.length) return
    api.patient(preload.patientId).then(p => { setPatient(p); setName(p.fullName); setPhone(p.phone ?? '') }).catch(() => {})
    setDoctor(preload.doctorName); setEncounterId(preload.encounterId)
    const ms = groupMeds(stock)
    setLines(preload.lines.filter(l => l.match).map(l => {
      const id = l.match!.id
      const med = ms.find(m => m.batches.some(b => b.id === id) || stock.find(s => s.id === id)?.sku === m.sku)
      return med ? { med, qty: med.packSize, discountPct: 0 } : null
    }).filter((x): x is Line => !!x))
  }, [preload, stock])

  // Customer by mobile number.
  useEffect(() => {
    // `phone` is already in stored form: 10 digits for India, "+<code><number>" for other countries.
    const d = phone.replace(/\D/g, '')
    if (patient && (patient.phone ?? '') === phone) return
    setPatient(null)
    if (d.length < (phone.startsWith('+') ? 8 : 10)) { setFound([]); return }
    // One customer with this number → pick them, unless a different name was already typed (then it's someone new
    // sharing the number, e.g. family; the match is still offered as a button).
    const t = setTimeout(() => api.patientsByPhone(phone).then(list => {
      setFound(list)
      const typed = nameRef.current.trim().toLowerCase()
      if (list.length === 1 && (!typed || typed === list[0].fullName.toLowerCase())) { setPatient(list[0]); setName(list[0].fullName) }
    }).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [phone]) // eslint-disable-line react-hooks/exhaustive-deps

  const matches = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    return meds.filter(m => m.name.toLowerCase().includes(s) || (m.generic ?? '').toLowerCase().includes(s) || m.sku.toLowerCase() === s || m.barcode === q.trim())
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(s)) - Number(a.name.toLowerCase().startsWith(s)))
      .slice(0, 10)
  }, [q, meds])
  useEffect(() => setHi(0), [q])

  /** `late`: added after a stock reload — the user may have moved on, so their cursor and typing are left alone. */
  const add = (m: Med, qty?: number, late?: string) => {
    if (m.stock <= 0) { toast(`${m.name} is out of stock`, true); return }
    const step = qty ?? (m.packSize > 1 ? m.packSize : 1)
    setLines(ls => {
      const ex = ls.find(l => l.med.sku === m.sku)
      if (ex) return ls.map(l => l === ex ? { ...l, qty: Math.min(m.stock, l.qty + step) } : l)
      return [...ls, { med: m, qty: Math.min(m.stock, step), discountPct: 0 }]
    })
    if (late === undefined) { setQ(''); searchRef.current?.focus(); return }
    setQ(cur => cur.trim() === late ? '' : cur)
    const at = document.activeElement
    if (!at || at === document.body || at === searchRef.current) searchRef.current?.focus()
  }
  const onSearchKey = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(matches.length - 1, h + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
    else if (e.key === 'Escape') setQ('')
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (matches[hi]) return add(matches[hi])
      // Nothing in the loaded list (e.g. stock just received on another computer, or a scanned code): reload and look again.
      const typed = q.trim()
      if (typed) {
        const fresh = await api.inventory().catch(() => null)
        if (fresh) setStock(fresh)
        const s = typed.toLowerCase()
        const m = groupMeds(fresh ?? []).find(x => x.barcode === typed || x.sku.toLowerCase() === s || x.name.toLowerCase().includes(s) || (x.generic ?? '').toLowerCase().includes(s))
        if (m) add(m, undefined, typed); else toast(`No medicine matches "${typed}"`, true)
      }
    }
  }
  const setLine = (i: number, patch: Partial<Line>) => setLines(ls => ls.map((l, j) => j === i ? { ...l, ...patch } : l))

  // Same maths as the server (MRP includes GST).
  const calc = useMemo(() => {
    const rows = lines.map(l => {
      const unit = l.med.mrp / l.med.packSize
      const gross = Math.round(unit * l.qty * 100) / 100
      const ld = Math.round(gross * l.discountPct) / 100
      return { l, unit, gross, ld }
    })
    const subtotal = rows.reduce((s, r) => s + r.gross, 0)
    const afterLine = subtotal - rows.reduce((s, r) => s + r.ld, 0)
    const bd = Math.min(Math.max(0, billDisc), afterLine)
    let taxable = 0
    rows.forEach(r => {
      const net = r.gross - r.ld - (afterLine ? bd * (r.gross - r.ld) / afterLine : 0)
      taxable += net * 100 / (100 + r.l.med.gstPct)
    })
    const exact = afterLine - bd
    const total = Math.round(exact)
    return { rows, subtotal, discount: subtotal - exact, taxable, tax: exact - taxable, roundOff: total - exact, total }
  }, [lines, billDisc])

  const scheduled = lines.filter(l => needsDoctor(l.med.schedule))
  const paid = mode === 'CREDIT' ? 0 : mode === 'SPLIT' ? split.CASH + split.UPI + split.CARD : calc.total
  const due = Math.max(0, calc.total - paid)
  const change = mode === 'CASH' && cashIn !== '' ? Math.max(0, Number(cashIn) - calc.total) : mode === 'SPLIT' ? Math.max(0, paid - calc.total) : 0

  const reset = () => {
    setLines([]); setPhone(''); setName(''); setPatient(null); setFound([]); setDoctor(''); setRxRef(''); setEncounterId(undefined)
    setBillDisc(0); setMode('CASH'); setCashIn(''); setSplit({ CASH: 0, UPI: 0, CARD: 0 }); onDone(); searchRef.current?.focus()
  }
  const hold = () => {
    if (!lines.length) return
    const h = [...held, { at: new Date().toISOString(), lines: lines.map(l => ({ sku: l.med.sku, qty: l.qty, discountPct: l.discountPct })), name, phone, doctor, rx: rxRef }]
    setHeld(h); saveHeld(h); toast('Bill put on hold'); reset()
  }
  const resume = (h: Held) => {
    setLines(h.lines.map(x => { const med = meds.find(m => m.sku === x.sku); return med ? { med, qty: Math.min(x.qty, med.stock), discountPct: x.discountPct } : null }).filter((x): x is Line => !!x))
    setName(h.name); setPhone(h.phone); setDoctor(h.doctor); setRxRef(h.rx)
    const rest = held.filter(x => x !== h); setHeld(rest); saveHeld(rest)
  }

  const save = async () => {
    if (!lines.length) return toast('Add medicines to the bill', true)
    if (scheduled.length && !doctor.trim()) return toast('Enter the prescribing doctor for ' + scheduled.map(l => l.med.name).join(', '), true)
    if (due > 0 && !patient && !(name.trim() && phone.replace(/\D/g, '').length >= (phone.startsWith('+') ? 8 : 10))) return toast('For credit, enter the customer name and mobile number', true)
    setBusy(true)
    try {
      const payments = mode === 'SPLIT' ? (['CASH', 'UPI', 'CARD'] as const).filter(m => split[m] > 0).map(m => ({ method: m, amount: split[m] }))
        : mode === 'CREDIT' ? [] : [{ method: mode, amount: calc.total }]
      const sale = await api.sell({
        patientId: patient?.id ?? null, customerName: patient ? undefined : name.trim() || undefined, customerPhone: phone || undefined,
        encounterId, doctorName: doctor.trim() || undefined, rxRef: rxRef.trim() || undefined,
        items: lines.map(l => ({ sku: l.med.sku, qty: l.qty, discountPct: l.discountPct })), discount: billDisc, payments, method: mode === 'CREDIT' ? 'CREDIT' : undefined,
      })
      setDone({ sale, change }); reset(); reload()
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }

  // F2 search · F4 save · F8 hold · Ctrl+Enter save
  useEffect(() => {
    const k = (e: globalThis.KeyboardEvent) => {
      if (done || wa) return
      if (e.key === 'F2') { e.preventDefault(); searchRef.current?.focus() }
      else if (e.key === 'F4' || (e.ctrlKey && e.key === 'Enter')) { e.preventDefault(); save() }
      else if (e.key === 'F8') { e.preventDefault(); hold() }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const showSubs = async (l: Line) => { setSubsFor(l); setSubs(await api.substitutes(l.med.sku).catch(() => [])) }

  return (
    <div className="split" style={{ ['--cols' as string]: 'minmax(0, 1fr) 360px' }}>
      <div className="stack">
        {preload && <div className="alert info"><ClipboardList size={18} /><div>Dispensing the prescription of <b>{preload.patientName}</b> from <b>{preload.doctorName}</b>. Quantities start at one strip — adjust to the prescribed days.</div></div>}
        <div className="card card-pad" style={{ position: 'relative' }}>
          <div className="search" style={{ maxWidth: 'none' }}>
            <Search size={16} />
            <input ref={searchRef} autoFocus placeholder="Type medicine / salt name, or scan the barcode — Enter adds it (F2)" value={q}
              onChange={e => setQ(e.target.value)} onKeyDown={onSearchKey} aria-label="Search medicine" />
          </div>
          {matches.length > 0 && (
            <div className="search-results" style={{ zIndex: 30, left: 16, right: 16 }}>
              {matches.map((m, i) => (
                <button key={m.sku} onMouseDown={() => add(m)} onMouseEnter={() => setHi(i)} style={{ background: i === hi ? 'var(--primary-soft)' : undefined }}>
                  <div style={{ flex: 1, textAlign: 'left' }}>
                    <div className="bold">{m.name} {m.schedule && m.schedule !== 'OTC' && <span className="badge warn" style={{ marginLeft: 4 }}>Sch {m.schedule}</span>}</div>
                    <div className="small muted">{m.generic ? m.generic + ' · ' : ''}{m.packSize > 1 ? `strip of ${m.packSize} · ` : ''}{m.rack ? 'rack ' + m.rack + ' · ' : ''}{m.batches.length} batch{m.batches.length === 1 ? '' : 'es'}{m.nearestExpiry ? ' · exp ' + m.nearestExpiry.slice(0, 7) : ''}</div>
                  </div>
                  <span className={'badge ' + (m.stock <= 0 ? 'bad' : 'ok')}>{m.stock <= 0 ? 'Out of stock' : packs(m.stock, m.packSize)}</span>
                  <span className="mono" style={{ minWidth: 70, textAlign: 'right' }}>{money(m.mrp)}</span>
                </button>
              ))}
            </div>
          )}
          <div className="row small muted" style={{ marginTop: 8, gap: 14, flexWrap: 'wrap' }}><Keyboard size={14} /> <span><b>↑↓</b> choose</span><span><b>Enter</b> add</span><span><b>F4</b> save bill</span><span><b>F8</b> hold</span><span><b>F2</b> search</span>
            {held.length > 0 && <span style={{ marginLeft: 'auto' }}>On hold: {held.map((h, i) => <button key={h.at} className="btn ghost sm" onClick={() => resume(h)}><PlayCircle size={13} /> {h.name || 'Bill ' + (i + 1)} ({h.lines.length})</button>)}</span>}
          </div>
        </div>

        <div className="card">
          <div className="card-head"><h3>Bill</h3><span className="badge">{lines.length} medicine{lines.length === 1 ? '' : 's'}</span></div>
          {lines.length ? (
            <div className="tbl-wrap"><table className="tbl">
              <thead><tr><th>Medicine</th><th>Quantity</th><th className="right">MRP</th><th>Disc %</th><th className="right">Amount</th><th /></tr></thead>
              <tbody>{calc.rows.map(({ l, gross, ld }, i) => (
                <tr key={l.med.sku}>
                  <td><b>{l.med.name}</b> {needsDoctor(l.med.schedule) && <span className="badge warn">Sch {l.med.schedule}</span>}
                    <div className="small muted">{l.med.generic ? l.med.generic + ' · ' : ''}GST {l.med.gstPct}% · {packs(l.med.stock, l.med.packSize)} in stock{l.med.rack ? ' · rack ' + l.med.rack : ''}</div></td>
                  <td><div className="row" style={{ gap: 4 }}>
                    <button className="icon-btn" title="Less" onClick={() => setLine(i, { qty: Math.max(1, l.qty - (l.med.packSize > 1 ? l.med.packSize : 1)) })}><Minus size={14} /></button>
                    <input type="number" aria-label="Units" style={{ width: 64 }} value={l.qty} min={1} onChange={e => setLine(i, { qty: Math.max(1, Math.min(l.med.stock, Number(e.target.value) || 1)) })} />
                    <button className="icon-btn" title="More" onClick={() => setLine(i, { qty: Math.min(l.med.stock, l.qty + (l.med.packSize > 1 ? l.med.packSize : 1)) })}><Plus size={14} /></button>
                  </div>{l.med.packSize > 1 && <div className="small muted">{packs(l.qty, l.med.packSize)}</div>}</td>
                  <td className="right mono">{money(l.med.mrp)}{l.med.packSize > 1 && <div className="small muted">/ {l.med.packSize}</div>}</td>
                  <td><input type="number" aria-label="Discount %" style={{ width: 56 }} min={0} max={100} value={l.discountPct} onChange={e => setLine(i, { discountPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} /></td>
                  <td className="right mono bold">{money(gross - ld)}</td>
                  <td><div className="row" style={{ gap: 2 }}>
                    {l.med.generic && <button className="icon-btn" title="Substitutes (same salt)" onClick={() => showSubs(l)}><ArrowLeftRight size={15} /></button>}
                    <button className="icon-btn" title="Remove" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={15} /></button></div></td>
                </tr>))}</tbody>
            </table></div>
          ) : <Empty text="Type a medicine name or scan a barcode to start the bill." />}
        </div>
      </div>

      <div className="card card-pad stack" style={{ gap: 10, alignSelf: 'start', position: 'sticky', top: 76 }}>
        <b>Customer</b>
        <PhoneInput placeholder="Mobile number" value={phone} onChange={setPhone} ariaLabel="Customer mobile" />
        {found.length > 0 && !patient && <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}><span className="small muted">Same number:</span>{found.map(p => <button key={p.id} className="btn ghost sm" onClick={() => { setPatient(p); setName(p.fullName) }}>{p.fullName}</button>)}</div>}
        <input placeholder="Customer name (walk-in if empty)" value={name} onChange={e => { setName(e.target.value); setPatient(null) }} aria-label="Customer name" />
        {patient && <div className="small muted">Regular customer · {patient.uhid}</div>}
        {scheduled.length > 0 && <>
          <div className="alert warn small" style={{ padding: '6px 10px' }}>Prescription medicine: {scheduled.map(l => l.med.name + ' (' + l.med.schedule + ')').join(', ')}</div>
          <input placeholder="Prescribing doctor (required)" value={doctor} onChange={e => setDoctor(e.target.value)} aria-label="Doctor" />
          <input placeholder={scheduled.some(l => l.med.schedule === 'X') ? 'Prescription no. (required for Schedule X)' : 'Prescription no. (optional)'} value={rxRef} onChange={e => setRxRef(e.target.value)} aria-label="Prescription reference" />
        </>}

        <div className="card card-pad small stack" style={{ gap: 4 }}>
          <div className="row"><span>Subtotal</span><span className="spacer" /><span className="mono">{money(calc.subtotal)}</span></div>
          <div className="row"><span>Bill discount ₹</span><span className="spacer" /><input type="number" aria-label="Bill discount" style={{ width: 90 }} value={billDisc} min={0} onChange={e => setBillDisc(Math.max(0, Number(e.target.value) || 0))} /></div>
          {calc.discount > 0 && <div className="row muted"><span>Total discount</span><span className="spacer" /><span className="mono">− {money(calc.discount)}</span></div>}
          <div className="row muted"><span>Taxable</span><span className="spacer" /><span className="mono">{money(calc.taxable)}</span></div>
          <div className="row muted"><span>CGST + SGST</span><span className="spacer" /><span className="mono">{money(calc.tax / 2)} + {money(calc.tax / 2)}</span></div>
          {Math.abs(calc.roundOff) >= 0.01 && <div className="row muted"><span>Round off</span><span className="spacer" /><span className="mono">{calc.roundOff > 0 ? '+' : ''}{calc.roundOff.toFixed(2)}</span></div>}
          <div className="row bold" style={{ fontSize: 20 }}><span>Total</span><span className="spacer" /><span className="mono">{money(calc.total)}</span></div>
        </div>

        <div className="seg" style={{ alignSelf: 'stretch', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          {(['CASH', 'UPI', 'CARD', 'CREDIT', 'SPLIT'] as PayMode[]).map(m => <button key={m} className={mode === m ? 'active' : ''} onClick={() => setMode(m)}>{m === 'CREDIT' ? 'Credit' : m === 'SPLIT' ? 'Split' : m}</button>)}
        </div>
        {mode === 'CASH' && <label className="field">Cash received<input type="number" value={cashIn} onChange={e => setCashIn(e.target.value === '' ? '' : Number(e.target.value))} placeholder={String(calc.total)} /></label>}
        {mode === 'SPLIT' && <div className="grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
          {(['CASH', 'UPI', 'CARD'] as const).map(m => <label key={m} className="field">{m}<input type="number" min={0} value={split[m]} onChange={e => setSplit({ ...split, [m]: Math.max(0, Number(e.target.value) || 0) })} /></label>)}
        </div>}
        {change > 0 && <div className="alert info small" style={{ padding: '6px 10px' }}>Give back change: <b>{money(change)}</b></div>}
        {due > 0 && lines.length > 0 && <div className="alert warn small" style={{ padding: '6px 10px' }}>On credit: <b>{money(due)}</b> — needs the customer's name and mobile.</div>}
        <div className="row" style={{ gap: 6 }}>
          <button className="btn secondary" onClick={hold} disabled={!lines.length} title="Hold (F8)"><PauseCircle size={16} /> Hold</button>
          <button className="btn lg" style={{ flex: 1, justifyContent: 'center' }} onClick={save} disabled={busy || !lines.length}><Receipt size={18} /> {busy ? 'Saving…' : 'Save bill (F4)'}</button>
        </div>
      </div>

      {subsFor && (
        <Modal title={`Substitutes for ${subsFor.med.name}`} onClose={() => setSubsFor(null)}>
          {subs.length === 0 ? <Empty text={`No other ${subsFor.med.generic} in stock.`} /> : (
            <table className="tbl"><tbody>{groupMeds(subs).map(m => (
              <tr key={m.sku}><td><b>{m.name}</b><div className="small muted">{m.generic} · {packs(m.stock, m.packSize)} in stock</div></td>
                <td className="right mono">{money(m.mrp)}</td>
                <td className="right"><button className="btn sm" onClick={() => {
                  setLines(ls => ls.map(l => l === subsFor ? { med: m, qty: Math.min(m.stock, subsFor.qty), discountPct: subsFor.discountPct } : l)); setSubsFor(null)
                }}>Use this</button></td></tr>))}</tbody></table>)}
        </Modal>
      )}
      {done && (
        <Modal title={`Bill ${done.sale.saleNo} saved`} onClose={() => setDone(null)}
          footer={<>
            <BillActions kind="PHARMACY_SALE" id={done.sale.id} number={done.sale.saleNo} total={done.sale.total} due={Number(done.sale.due ?? 0)} name={done.sale.customerName} phone={done.sale.customerPhone} />
            <button className="btn secondary" onClick={() => print.pharmacy(cfg, done.sale)}><Printer size={16} /> Print</button>
            <button className="btn secondary" onClick={() => { setWa(done.sale); setDone(null) }}><MessageCircle size={16} color="#25D366" /> WhatsApp bill</button>
            <button className="btn" autoFocus onClick={() => setDone(null)}><X size={16} /> New bill</button></>}>
          <div className="stack" style={{ gap: 6 }}>
            <div className="row" style={{ fontSize: 22 }}><b>{money(done.sale.total)}</b><span className="spacer" /><span className="badge">{done.sale.method}</span></div>
            {done.change > 0 && <div className="alert info">Give back change: <b>{money(done.change)}</b></div>}
            {Number(done.sale.due) > 0 && <div className="alert warn">{money(Number(done.sale.due))} on credit for {done.sale.customerName}</div>}
            <div className="small muted">{done.sale.items.length} line{done.sale.items.length === 1 ? '' : 's'} (batches with the nearest expiry were used) · GST {money(Number(done.sale.tax ?? 0))}</div>
          </div>
        </Modal>
      )}
      {wa && <WhatsAppModal phone={wa.customerPhone} patientId={wa.patientId} context="invoice" onClose={() => setWa(null)}
        attachPdf={{ path: `/pdf/pharmacy-sale/${wa.id}`, fileName: `${wa.saleNo}.pdf` }}
        vars={{ name: wa.customerName, invoiceNo: wa.saleNo, amount: money(wa.total), paid: money(Number(wa.paid ?? wa.total)), balance: money(Number(wa.due ?? 0)) }} />}
    </div>
  )
}
