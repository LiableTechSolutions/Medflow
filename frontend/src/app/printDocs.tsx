import { AdmissionDetail, Encounter, InvoiceDetail, LabOrder, Patient, Report, Sale, Token } from '../api'
import { Cfg } from './context'
import { printDocument } from './print'
import { Barcode } from './barcode'
import { age, fmtDate, fmtTime, money } from './ui'
import QRCode from 'qrcode'
import { upiLink } from './extras'

/** Scan-to-pay block for a bill: a UPI QR with the amount due already filled in. */
export type PayQr = { src: string; amount: number; upiId: string; payee: string }

export async function payQr(cfg: Cfg, amount: number, note: string): Promise<PayQr | undefined> {
  const upiId = cfg['payments.upiId']
  if (!upiId || !(amount > 0)) return undefined
  const payee = cfg['payments.upiName'] || cfg['brand.name'] || 'Clinic'
  try { return { src: await QRCode.toDataURL(upiLink(upiId, payee, amount, note), { width: 240, margin: 1 }), amount, upiId, payee } }
  catch { return undefined }
}

function PayBlock({ q }: { q?: PayQr }) {
  if (!q) return null
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10, padding: 8, border: '1px dashed #94a3b8', borderRadius: 6, breakInside: 'avoid' }}>
      <img src={q.src} alt="UPI QR" style={{ width: 96, height: 96, imageRendering: 'pixelated' }} />
      <div><div style={{ fontWeight: 700, fontSize: '1.15em' }}>Scan &amp; pay {money(q.amount)}</div>
        <div style={{ fontSize: '.85em' }}>Any UPI app (GPay, PhonePe, Paytm, BHIM) — the amount is filled in.</div>
        <div style={{ fontSize: '.8em' }}>UPI ID: {q.upiId} · {q.payee}</div></div>
    </div>
  )
}

const dt = (s?: string) => (s ? `${fmtDate(s)} ${fmtTime(s)}` : '—')

export function PrescriptionBody({ p, e }: { p: Patient; e: Encounter }) {
  const v = Object.entries(e.vitals ?? {}).filter(([, x]) => x)
  return (
    <>
      <div className="meta">
        <div><b>{p.fullName}</b> ({p.uhid})</div><div className="r">{fmtDate(e.visitAt)}</div>
        <div>{age(p.dob)} {p.gender} {p.bloodGroup ? `· ${p.bloodGroup}` : ''}</div><div className="r">{e.doctorName}</div>
        {p.allergies && <div style={{ gridColumn: '1 / -1' }}><b>Allergies:</b> {p.allergies}</div>}
      </div>
      {v.length > 0 && <div style={{ marginBottom: 6 }}><b>Vitals:</b> {v.map(([k, x]) => `${k.toUpperCase()} ${x}`).join(' · ')}</div>}
      {e.complaints && <div><b>Complaints:</b> {e.complaints}</div>}
      {e.diagnosis && <div><b>Diagnosis:</b> {e.diagnosis}</div>}
      <div className="rx-mark">℞</div>
      <table><thead><tr><th>#</th><th>Medicine</th><th>Dose</th><th>Frequency</th><th>Duration</th></tr></thead>
        <tbody>{e.prescription.map((r, i) => <tr key={i}><td>{i + 1}</td><td><b>{r.drug}</b>{r.instructions && <div style={{ fontSize: '.85em' }}>{r.instructions}</div>}</td><td>{r.dose}</td><td>{r.frequency}</td><td>{r.duration}</td></tr>)}</tbody></table>
      {e.advice && <div><b>Advice:</b> {e.advice}</div>}
      {e.followUp && <div><b>Follow-up:</b> {fmtDate(e.followUp)}</div>}
    </>
  )
}

export function InvoiceBody({ d, pay }: { d: InvoiceDetail; pay?: PayQr }) {
  const i = d.invoice
  return (
    <>
      <div className="meta"><div><b>{i.patientName}</b> ({i.uhid})</div><div className="r">Invoice <b>{i.invoiceNo}</b></div><div /><div className="r">{fmtDate(i.invoiceDate)}</div></div>
      <table><thead><tr><th>Item</th><th className="r">Qty</th><th className="r">Rate</th><th className="r">Amount</th></tr></thead>
        <tbody>{d.items.map(x => <tr key={x.id}><td>{x.description}</td><td className="r">{x.qty}</td><td className="r">{money(x.unitPrice)}</td><td className="r">{money(x.amount)}</td></tr>)}</tbody></table>
      <div className="tot">
        <div><span>Subtotal</span><span>{money(i.subtotal)}</span></div>
        {Number(i.discount) > 0 && <div><span>Discount</span><span>− {money(i.discount)}</span></div>}
        {Number(i.tax) > 0 && <div><span>Tax</span><span>{money(i.tax)}</span></div>}
        <div className="grand"><span>Total</span><span>{money(i.total)}</span></div>
        <div><span>Paid</span><span>{money(i.paid)}</span></div>
        <div><span>Balance</span><span>{money(i.total - i.paid)}</span></div>
      </div>
      {d.payments.length > 0 && <div style={{ fontSize: '.85em', marginTop: 6 }}>Payments: {d.payments.map(p => `${p.method} ${money(p.amount)}`).join(', ')}</div>}
      <PayBlock q={pay} />
    </>
  )
}

export function LabBody({ o }: { o: LabOrder }) {
  return (
    <>
      <div className="meta">
        <div><b>{o.patientName}</b> ({o.uhid})</div><div className="r">Order <b>{o.orderNo}</b></div>
        <div>{age(o.dob)} {o.gender}</div><div className="r">Ref: {o.doctorName ?? 'Self'}</div>
        <div>Collected: {dt(o.collectedAt)}</div><div className="r">Reported: {dt(o.resultedAt)}</div>
      </div>
      <table><thead><tr><th>Test</th><th>Result</th><th>Unit</th><th>Reference range</th><th>Flag</th></tr></thead>
        <tbody>{o.items.map(i => (
          <tr key={i.id}><td>{i.name}</td><td className={'flag-' + (i.flag ?? '')}>{i.result ?? 'Pending'}</td><td>{i.unit}</td>
            <td>{i.refLow ?? ''} – {i.refHigh ?? ''}</td><td>{i.flag && i.flag !== 'NORMAL' ? i.flag : ''}</td></tr>))}</tbody></table>
      {o.status !== 'VERIFIED' && <div style={{ fontSize: '.85em', fontStyle: 'italic' }}>Provisional report — pending verification.</div>}
    </>
  )
}

export function PharmacyBody({ s, pay }: { s: Sale; pay?: PayQr }) {
  const tax = Number(s.tax ?? 0)
  // GST per rate (CGST = SGST = half), as shown on Indian pharmacy bills.
  const byRate = new Map<number, { taxable: number; tax: number }>()
  s.items.forEach(x => { const r = Number(x.gstPct ?? 0); const v = byRate.get(r) ?? { taxable: 0, tax: 0 }; byRate.set(r, { taxable: v.taxable + Number(x.taxable ?? 0), tax: v.tax + Number(x.tax ?? 0) }) })
  return (
    <>
      <div className="meta" style={{ gridTemplateColumns: '1fr 1fr' }}><div>Bill <b>{s.saleNo}</b></div><div className="r">{dt(s.saleAt)}</div>
        <div>{s.customerName}{s.customerPhone ? ' · ' + s.customerPhone : ''}</div><div className="r">{s.method}</div>
        {s.doctorName && <div>Dr: {s.doctorName}{s.rxRef ? ' · Rx ' + s.rxRef : ''}</div>}</div>
      <table><thead><tr><th>Item</th><th className="r">Qty</th><th className="r">Amt</th></tr></thead>
        <tbody>{s.items.map(x => <tr key={x.id}><td>{x.name}{x.schedule && x.schedule !== 'OTC' ? ` (${x.schedule})` : ''}
          <div style={{ fontSize: '.8em' }}>{x.batch ? 'Batch ' + x.batch + ' · ' : ''}MRP {money(x.mrp)}{x.hsn ? ' · HSN ' + x.hsn : ''}{Number(x.gstPct ?? 0) ? ` · GST ${x.gstPct}%` : ''}</div></td>
          <td className="r">{x.qty}</td><td className="r">{money(x.amount)}</td></tr>)}</tbody></table>
      <div className="tot" style={{ width: '100%' }}>
        <div><span>Subtotal</span><span>{money(s.subtotal)}</span></div>
        {Number(s.discount) > 0 && <div><span>Discount</span><span>− {money(s.discount)}</span></div>}
        {tax > 0 && [...byRate.entries()].filter(([, v]) => v.tax > 0).map(([r, v]) =>
          <div key={r} style={{ fontSize: '.85em' }}><span>GST {r}% on {money(v.taxable)}</span><span>CGST {money(v.tax / 2)} + SGST {money(v.tax / 2)}</span></div>)}
        {Math.abs(Number(s.roundOff ?? 0)) >= 0.01 && <div><span>Round off</span><span>{Number(s.roundOff).toFixed(2)}</span></div>}
        <div className="grand"><span>Total</span><span>{money(s.total)}</span></div>
        {(s.payments ?? []).filter(p => p.kind === 'SALE').map((p, i) => <div key={i} style={{ fontSize: '.85em' }}><span>Paid · {p.method}</span><span>{money(p.amount)}</span></div>)}
        {Number(s.due ?? 0) > 0 && <div><span>Balance due</span><span>{money(Number(s.due))}</span></div>}
      </div>
      <PayBlock q={pay} />
      <div style={{ fontSize: '.8em', textAlign: 'center', marginTop: 6 }}>Prices include GST. Medicines once sold are taken back only with the bill, in good condition.</div>
    </>
  )
}

export function TokenBody({ t, queue }: { t: Token; queue: string }) {
  return (
    <div style={{ textAlign: 'center' }}>
      <div>{queue}</div>
      <div style={{ fontSize: '3em', fontWeight: 800, margin: '6px 0' }}>{t.tokenNo}</div>
      <div>{t.patientName}</div><div style={{ fontSize: '.85em' }}>{dt(t.issuedAt)}</div>
      <div style={{ fontSize: '.85em', marginTop: 6 }}>Please wait for your number on the display.</div>
    </div>
  )
}

export function ReportBody({ r }: { r: Report }) {
  return (
    <>
      <div className="meta"><div><b>{r.name}</b></div><div className="r">{fmtDate(r.from)} – {fmtDate(r.to)}</div></div>
      <table><thead><tr>{r.columns.map(c => <th key={c.key} className={c.type === 'money' || c.type === 'number' ? 'r' : ''}>{c.label}</th>)}</tr></thead>
        <tbody>{r.rows.map((row, i) => <tr key={i}>{r.columns.map(c => <td key={c.key} className={c.type === 'money' || c.type === 'number' ? 'r' : ''}>{formatCell(row[c.key], c.type)}</td>)}</tr>)}</tbody></table>
    </>
  )
}

export function LabelBody({ o }: { o: LabOrder }) {
  const samples = [...new Set(o.items.map(i => i.code))].join(', ')
  return (
    <div className="label-sheet" style={{ lineHeight: 1.2 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}><span>{o.patientName.slice(0, 22)}</span><span>{age(o.dob)} {o.gender}</span></div>
      <Barcode value={o.orderNo} height={26} module={1.15} />
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{o.uhid}</span><span>{fmtDate(o.collectedAt ?? o.orderedAt)} {fmtTime(o.collectedAt ?? o.orderedAt)}</span></div>
      <div style={{ overflow: 'hidden', whiteSpace: 'nowrap' }}>{o.priority === 'STAT' ? 'STAT · ' : ''}{samples}</div>
    </div>
  )
}

export function DischargeBody({ d, summary }: { d: AdmissionDetail; summary: string }) {
  const a = d.admission
  return (
    <>
      <div className="meta">
        <div><b>{a.patientName}</b> ({a.uhid})</div><div className="r">Admission <b>{a.admNo}</b></div>
        <div>{age(a.dob)} {a.gender}</div><div className="r">{a.wardName} · Bed {a.bedNo}</div>
        <div>Admitted: {dt(a.admittedAt)}</div><div className="r">Discharged: {a.dischargedAt ? dt(a.dischargedAt) : '—'}</div>
        <div>Treating doctor: {a.doctorName}</div><div className="r">{a.dischargeType ? 'Discharge: ' + a.dischargeType.toLowerCase() : ''}</div>
      </div>
      <div className="pre">{summary.split('\n').map((line, i) => /^[A-Z][A-Z /&-]{3,}$/.test(line.trim()) ? <div key={i} className="sec">{line}</div> : <div key={i}>{line || '\u00a0'}</div>)}</div>
    </>
  )
}

export function formatCell(v: unknown, type: string): string {
  if (v === null || v === undefined || v === '') return '—'
  if (type === 'money') return money(Number(v))
  if (type === 'date') return fmtDate(String(v))
  if (type === 'datetime') return dt(String(v))
  return String(v)
}

export const print = {
  prescription: (cfg: Cfg, p: Patient, e: Encounter) => printDocument(cfg, 'prescription', 'Prescription', <PrescriptionBody p={p} e={e} />),
  invoice: async (cfg: Cfg, d: InvoiceDetail) => {
    const pay = await payQr(cfg, d.invoice.total - d.invoice.paid, 'Invoice ' + d.invoice.invoiceNo)
    printDocument(cfg, 'invoice', d.invoice.paid >= d.invoice.total ? 'Receipt' : 'Invoice', <InvoiceBody d={d} pay={pay} />)
  },
  lab: (cfg: Cfg, o: LabOrder) => printDocument(cfg, 'lab', 'Laboratory report', <LabBody o={o} />),
  pharmacy: async (cfg: Cfg, s: Sale) => {
    const pay = await payQr(cfg, Number(s.due ?? 0), 'Bill ' + s.saleNo)
    printDocument(cfg, 'pharmacy', 'Pharmacy bill', <PharmacyBody s={s} pay={pay} />)
  },
  token: (cfg: Cfg, t: Token, queue: string) => printDocument(cfg, 'token', 'Token', <TokenBody t={t} queue={queue} />),
  report: (cfg: Cfg, r: Report) => printDocument(cfg, 'report', 'Report', <ReportBody r={r} />),
  label: (cfg: Cfg, o: LabOrder) => printDocument(cfg, 'label', '', <LabelBody o={o} />),
  discharge: (cfg: Cfg, d: AdmissionDetail, summary: string) => printDocument(cfg, 'discharge', 'Discharge summary', <DischargeBody d={d} summary={summary} />),
}

/** Sample data for the template editor's live preview. */
export const SAMPLE = {
  patient: { id: 1, uhid: 'UH000001', fullName: 'Ananya Desai', gender: 'F', dob: '1990-04-12', bloodGroup: 'B+', allergies: 'Penicillin' } as Patient,
  encounter: {
    id: 1, patientId: 1, patientName: 'Ananya Desai', uhid: 'UH000001', doctorId: 1, doctorName: 'Dr. Meera Iyer', visitAt: new Date().toISOString(),
    complaints: 'Fever 3 days, dry cough', vitals: { bp: '118/76', pulse: '92', temp: '100.8' }, diagnosis: 'Acute viral URTI',
    advice: 'Plenty of fluids and rest.', status: 'SIGNED',
    prescription: [{ drug: 'Paracetamol 650 mg', dose: '1 tab', frequency: '1-1-1', duration: '3 days', instructions: 'After food' }, { drug: 'Levocetirizine 5 mg', dose: '1 tab', frequency: '0-0-1', duration: '5 days' }],
  } as Encounter,
  invoice: {
    invoice: { id: 1, invoiceNo: 'INV-00042', patientId: 1, patientName: 'Ananya Desai', uhid: 'UH000001', invoiceDate: new Date().toISOString(), subtotal: 1400, discount: 100, tax: 0, total: 1300, paid: 1300, status: 'PAID' },
    items: [{ id: 1, description: 'Specialist consultation', qty: 1, unitPrice: 1000, taxPct: 0, amount: 1000 }, { id: 2, description: 'ECG', qty: 1, unitPrice: 400, taxPct: 0, amount: 400 }],
    payments: [{ id: 1, amount: 1300, method: 'UPI', paidAt: new Date().toISOString() }],
  } as InvoiceDetail,
  lab: {
    id: 1, orderNo: 'LAB-00012', patientId: 1, patientName: 'Ananya Desai', uhid: 'UH000001', gender: 'F', dob: '1990-04-12', doctorName: 'Dr. Arjun Rao',
    status: 'VERIFIED', priority: 'ROUTINE', orderedAt: new Date().toISOString(), collectedAt: new Date().toISOString(), resultedAt: new Date().toISOString(),
    items: [{ id: 1, testId: 1, code: 'HB', name: 'Haemoglobin', unit: 'g/dL', refLow: 12, refHigh: 16, result: '13.4', flag: 'NORMAL', price: 150, tatHours: 4 },
      { id: 2, testId: 5, code: 'CHOL', name: 'Total cholesterol', unit: 'mg/dL', refLow: 0, refHigh: 200, result: '232', flag: 'HIGH', price: 300, tatHours: 6 }],
  } as LabOrder,
  sale: {
    id: 1, saleNo: 'PH-00031', customerName: 'Ananya Desai', saleAt: new Date().toISOString(), subtotal: 186, discount: 6, total: 180, method: 'UPI',
    items: [{ id: 1, itemId: 1, name: 'Paracetamol 650 mg (10 tabs)', batch: 'PC2409', qty: 2, mrp: 30, amount: 60 }, { id: 2, itemId: 3, name: 'Levocetirizine 5 mg', batch: 'LV2502', qty: 1, mrp: 48, amount: 48 }],
  } as Sale,
  discharge: {
    admission: { id: 1, admNo: 'ADM-00042', patientId: 1, patientName: 'Ananya Desai', uhid: 'UH000001', gender: 'F', dob: '1990-04-12', doctorName: 'Dr. Arjun Rao', bedNo: 'P-201', wardName: 'Private Rooms',
      admittedAt: new Date(Date.now() - 3 * 86400000).toISOString(), dischargedAt: new Date().toISOString(), dischargeType: 'NORMAL', status: 'DISCHARGED', deposit: 10000, days: 3, bedCharges: 10500, otherCharges: 4200 },
    notes: [], charges: [], beds: [],
  } as AdmissionDetail,
  dischargeText: 'DIAGNOSIS\nCommunity-acquired pneumonia, right lower lobe\n\nCOURSE IN HOSPITAL\nTreated with IV antibiotics and nebulisation. Fever settled on day 2; oxygen weaned on day 3.\n\nMEDICATIONS ON DISCHARGE\n- Tab. Amoxicillin-clavulanate 625 mg, 1-0-1 for 5 days\n- Tab. Paracetamol 650 mg SOS\n\nFOLLOW-UP\nReview in OPD after 7 days with chest X-ray.',
  token: { id: 1, tokenNo: 'GEN-014', patientName: 'Ananya Desai', priority: 0, status: 'WAITING', issuedAt: new Date().toISOString() } as Token,
  report: {
    key: 'daily-collections', name: 'Daily collections', description: '', chart: null, from: new Date().toISOString(), to: new Date().toISOString(),
    columns: [{ key: 'd', label: 'Date', type: 'date' }, { key: 'm', label: 'Method', type: 'text' }, { key: 'a', label: 'Amount', type: 'money' }],
    rows: [{ d: new Date().toISOString(), m: 'UPI', a: 4600 }, { d: new Date().toISOString(), m: 'CASH', a: 1850 }],
  } as Report,
}
