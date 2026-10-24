import { useEffect, useRef, useState } from 'react'
import { Bell, Copy, Download, ExternalLink, FileText, Link2, Mail, Paperclip, QrCode, RefreshCw, Trash2, Upload } from 'lucide-react'
import QRCode from 'qrcode'
import { useNavigate } from 'react-router-dom'
import { api, FileAttachment, Note, PaymentLink } from '../api'
import { useApp } from './context'
import { fmtDate, fmtTime, Modal, money } from './ui'
import { WhatsAppModal } from './whatsapp'

/** A QR code image for any text (UPI payment, authenticator set-up). */
export function Qr({ text, size = 180 }: { text: string; size?: number }) {
  const [src, setSrc] = useState('')
  useEffect(() => { QRCode.toDataURL(text, { width: size, margin: 1 }).then(setSrc).catch(() => setSrc('')) }, [text, size])
  return src ? <img src={src} width={size} height={size} alt="QR code" style={{ imageRendering: 'pixelated' }} /> : null
}

/** UPI payment link: any UPI app (GPay, PhonePe, Paytm, BHIM) opens it with the amount filled in. */
export function upiLink(upiId: string, name: string, amount: number, note: string) {
  const p = new URLSearchParams({ pa: upiId, pn: name, am: amount.toFixed(2), cu: 'INR', tn: note.slice(0, 50) })
  return 'upi://pay?' + p.toString().replace(/\+/g, '%20')
}

// ---- the bell

export function NotificationBell() {
  const { user } = useApp()
  const nav = useNavigate()
  const [data, setData] = useState<{ unread: number; items: Note[] } | null>(null)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const load = () => api.notifications().then(setData).catch(() => {})
  useEffect(() => { load(); const t = window.setInterval(load, 60_000); return () => window.clearInterval(t) }, [user?.id])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])
  const read = async (keys: string[]) => setData(await api.readNotes(keys))
  const items = data?.items ?? []
  const tone: Record<string, string> = { bad: 'var(--bad)', warn: 'var(--warn)', info: 'var(--info)' }
  return (
    <div ref={box} style={{ position: 'relative' }}>
      <button className="icon-btn" title="Notifications" aria-label={`Notifications (${data?.unread ?? 0} new)`} onClick={() => setOpen(o => !o)} style={{ position: 'relative' }}>
        <Bell size={18} />
        {(data?.unread ?? 0) > 0 && <span style={{ position: 'absolute', top: 2, right: 2, minWidth: 16, height: 16, padding: '0 4px', borderRadius: 8, background: 'var(--bad)', color: '#fff', fontSize: 10, lineHeight: '16px', fontWeight: 700 }}>{data!.unread}</span>}
      </button>
      {open && (
        <div className="card" role="dialog" aria-label="Notifications" style={{ position: 'absolute', right: 0, top: 40, width: 360, maxHeight: 460, overflow: 'auto', zIndex: 60, boxShadow: '0 10px 30px rgba(0,0,0,.15)' }}>
          <div className="card-head"><h3>Notifications</h3>{items.some(i => !i.read) && <button className="btn ghost sm" onClick={() => read(items.filter(i => !i.read).map(i => i.key))}>Mark all read</button>}</div>
          {items.length === 0 && <div className="empty small" style={{ padding: 16 }}>Nothing needs attention.</div>}
          {items.map(n => (
            <button key={n.key} onClick={() => { read([n.key]); setOpen(false); nav(n.link) }}
              style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, borderTop: '1px solid var(--border)', padding: '10px 14px', cursor: 'pointer', background: n.read ? 'transparent' : 'var(--surface-2)', font: 'inherit', color: 'inherit' }}>
              <div className="row" style={{ gap: 8 }}><span className="dot" style={{ background: tone[n.severity], width: 8, height: 8 }} /><b className="small">{n.title}</b></div>
              {n.detail && <div className="small muted" style={{ marginLeft: 16 }}>{n.detail}</div>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ---- files on a record

export function Attachments({ entity, entityId, title = 'Files' }: { entity: string; entityId: number; title?: string }) {
  const { toast, user, isAdmin } = useApp()
  const [list, setList] = useState<FileAttachment[]>([])
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { api.attachments(entity, entityId).then(setList).catch(() => {}) }, [entity, entityId])
  const upload = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    try { for (const f of Array.from(files)) setList(await api.uploadAttachment(entity, entityId, f)); toast('File added') }
    catch (e) { toast((e as Error).message, true) } finally { setBusy(false); if (input.current) input.current.value = '' }
  }
  const remove = async (a: FileAttachment) => {
    if (!window.confirm(`Delete ${a.fileName}?`)) return
    try { await api.deleteAttachment(a.id); setList(list.filter(x => x.id !== a.id)) } catch (e) { toast((e as Error).message, true) }
  }
  const size = (n: number) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'
  return (
    <div className="card">
      <div className="card-head"><h3><Paperclip size={15} style={{ verticalAlign: -2 }} /> {title}</h3>
        <button className="btn sm secondary" disabled={busy} onClick={() => input.current?.click()}><Upload size={14} /> {busy ? 'Uploading…' : 'Add file'}</button>
        <input ref={input} type="file" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx,.xls,.xlsx" onChange={e => upload(e.target.files)} aria-label="Add file" /></div>
      {list.length === 0 ? <div className="empty small" style={{ padding: 14 }}>No files yet — ID proofs, reports, scans (PDF, images, Word, Excel; up to 10 MB).</div> : (
        <table className="tbl"><tbody>{list.map(a => (
          <tr key={a.id}><td><FileText size={14} style={{ verticalAlign: -2 }} /> <a href="#" onClick={e => { e.preventDefault(); api.openFile(`/attachments/${a.id}/file?inline=true`).catch(x => toast((x as Error).message, true)) }}>{a.fileName}</a>
            <div className="small muted">{size(a.sizeBytes)} · {a.uploadedBy} · {fmtDate(a.at)}{a.note ? ' · ' + a.note : ''}</div></td>
            <td className="right"><button className="icon-btn" title="Download" onClick={() => api.openFile(`/attachments/${a.id}/file`, a.fileName)}><Download size={14} /></button>
              {(isAdmin || a.uploadedBy === user?.fullName) && <button className="icon-btn" title="Delete" onClick={() => remove(a)}><Trash2 size={14} /></button>}</td></tr>))}</tbody></table>)}
    </div>
  )
}

// ---- bill actions: PDF, email, UPI QR, payment link

export function BillActions({ kind, id, number, total, due, name, phone }: {
  kind: 'INVOICE' | 'PHARMACY_SALE'; id: number; number: string; total: number; due: number; name?: string; phone?: string | null
}) {
  const { cfg, toast } = useApp()
  const pdfPath = kind === 'INVOICE' ? `/pdf/invoice/${id}` : `/pdf/pharmacy-sale/${id}`
  const [email, setEmail] = useState(false)
  const [upi, setUpi] = useState(false)
  const [link, setLink] = useState(false)
  const upiId = cfg['payments.upiId']
  const hasRazorpay = !!cfg['payments.razorpayKeyId']
  return (
    <>
      <button className="btn secondary sm" onClick={() => api.openFile(pdfPath, `${number}.pdf`).catch(e => toast((e as Error).message, true))}><Download size={14} /> PDF</button>
      <button className="btn secondary sm" onClick={() => setEmail(true)}><Mail size={14} /> Email</button>
      {due > 0 && upiId && <button className="btn secondary sm" onClick={() => setUpi(true)}><QrCode size={14} /> UPI QR</button>}
      {due > 0 && hasRazorpay && <button className="btn secondary sm" onClick={() => setLink(true)}><Link2 size={14} /> Payment link</button>}
      {email && <EmailBill kind={kind} id={id} number={number} total={total} name={name} onClose={() => setEmail(false)} />}
      {upi && upiId && (
        <Modal title={`Pay ${money(due)} by UPI`} onClose={() => setUpi(false)}>
          <div className="stack" style={{ alignItems: 'center', gap: 8 }}>
            <Qr text={upiLink(upiId, cfg['payments.upiName'] || cfg['brand.name'] || 'Clinic', due, number)} size={220} />
            <div className="small muted">Scan with any UPI app (GPay, PhonePe, Paytm, BHIM) — amount {money(due)} is filled in.</div>
            <div className="small"><b data-no-translate>{upiId}</b></div>
            <div className="small muted">When the money arrives, record the payment as UPI on the bill.</div>
          </div>
        </Modal>
      )}
      {link && <PaymentLinks kind={kind} id={id} due={due} name={name} phone={phone} onClose={() => setLink(false)} />}
    </>
  )
}

function EmailBill({ kind, id, number, total, name, onClose }: { kind: string; id: number; number: string; total: number; name?: string; onClose: () => void }) {
  const { cfg, toast } = useApp()
  const [to, setTo] = useState('')
  const [body, setBody] = useState(`Dear ${name ?? 'customer'},\n\nPlease find attached ${number} for ${money(total)}.\n\nThank you,\n${cfg['brand.name'] ?? ''}`)
  const [busy, setBusy] = useState(false)
  const send = async () => {
    setBusy(true)
    try {
      const r = await api.sendMessage({ channel: 'EMAIL', to: to.trim(), subject: `${number} — ${cfg['brand.name'] ?? ''}`, body, attach: kind === 'INVOICE' ? 'invoice' : 'pharmacy-sale', attachId: id, context: 'bill' })
      toast(r.status === 'SENT' ? 'Email sent' : r.status === 'QUEUED' ? 'No connection now — the email will go out automatically' : 'Not sent: ' + (r.error ?? ''), r.status === 'FAILED')
      if (r.status !== 'FAILED') onClose()
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  return (
    <Modal title={`Email ${number}`} onClose={onClose} footer={<><button className="btn secondary" onClick={onClose}>Cancel</button><button className="btn" disabled={busy || !to.includes('@')} onClick={send}><Mail size={15} /> {busy ? 'Sending…' : 'Send with PDF'}</button></>}>
      <div className="stack" style={{ gap: 10 }}>
        <label className="field">Email address<input type="email" value={to} onChange={e => setTo(e.target.value)} autoFocus /></label>
        <label className="field">Message<textarea rows={6} value={body} onChange={e => setBody(e.target.value)} data-no-translate /></label>
        <div className="small muted">The bill is attached as a PDF.</div>
      </div>
    </Modal>
  )
}

function PaymentLinks({ kind, id, due, name, phone, onClose }: { kind: string; id: number; due: number; name?: string; phone?: string | null; onClose: () => void }) {
  const { toast, cfg } = useApp()
  const [links, setLinks] = useState<PaymentLink[]>([])
  const [busy, setBusy] = useState(false)
  const [wa, setWa] = useState<PaymentLink | null>(null)
  useEffect(() => { api.paymentLinks(kind, id).then(setLinks).catch(() => {}) }, [kind, id])
  const create = async () => {
    setBusy(true)
    try { const l = await api.createPaymentLink(kind, id); setLinks([l, ...links]) } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  const refresh = async (l: PaymentLink) => {
    try { const r = await api.refreshPaymentLink(l.id); setLinks(links.map(x => x.id === l.id ? r : x)); toast(r.status === 'PAID' ? 'Paid — the bill is updated' : 'Not paid yet') }
    catch (e) { toast((e as Error).message, true) }
  }
  const active = links.find(l => l.status !== 'PAID' && l.status !== 'CANCELLED' && l.status !== 'EXPIRED')
  return (
    <Modal title="Online payment link" onClose={onClose}>
      <div className="stack" style={{ gap: 10 }}>
        <div className="small muted">The customer pays {money(due)} online (UPI, card, net banking). The bill is marked paid automatically when Razorpay confirms (or press "Check").</div>
        {!active && <button className="btn" disabled={busy} onClick={create}><Link2 size={15} /> {busy ? 'Creating…' : `Create link for ${money(due)}`}</button>}
        {links.map(l => (
          <div key={l.id} className="card card-pad row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className={'badge ' + (l.status === 'PAID' ? 'ok' : 'warn')}>{l.status}</span>
            <a href={l.short_url} target="_blank" rel="noreferrer" data-no-translate>{l.short_url}</a><span className="small muted">{money(l.amount)}</span>
            <span className="spacer" />
            <button className="icon-btn" title="Copy link" onClick={() => navigator.clipboard?.writeText(l.short_url).then(() => toast('Link copied'))}><Copy size={14} /></button>
            {l.status !== 'PAID' && <><button className="btn sm secondary" onClick={() => setWa(l)}><ExternalLink size={13} /> WhatsApp</button>
              <button className="btn sm ghost" onClick={() => refresh(l)}><RefreshCw size={13} /> Check</button></>}
          </div>))}
      </div>
      {wa && <WhatsAppModal phone={phone} onClose={() => setWa(null)} vars={{ name }}
        text={`Hello ${name ?? ''}, please pay ${money(due)} for your bill at ${cfg['brand.name'] ?? ''} using this secure link: ${wa.short_url}`} />}
    </Modal>
  )
}

export function when(iso?: string) {
  return iso ? `${fmtDate(iso)} ${fmtTime(iso)}` : '—'
}
