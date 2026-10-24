import { useEffect, useState } from 'react'
import { ExternalLink, MessageCircle, Send } from 'lucide-react'
import { api, WhatsAppSendInput } from '../api'
import { Cfg, useApp } from './context'
import { Modal } from './ui'
import { CLIENT } from '../edition'
import { PhoneInput } from './phone'

/**
 * Send a WhatsApp message to any number, saved as a patient or not.
 * "Click to send" (default): opens WhatsApp on this computer with the number and message filled in.
 * "Connected number" (Evolution API): MedFlow sends it directly from the hospital's linked WhatsApp.
 */

export type WaContext = 'general' | 'appointment' | 'invoice' | 'lab'

export const WA_TEMPLATES: Record<WaContext, { label: string; text: string }> = {
  general: { label: 'General message', text: 'Hello {name},\n\n\n— {clinic}' },
  appointment: {
    label: 'Appointment',
    text: 'Hello {name}, your appointment with {doctor} at {clinic} is on {date} at {time}. Please arrive 10 minutes early. Reply here if you need to change it.',
  },
  invoice: { label: 'Bill / receipt', text: 'Hello {name}, thank you for visiting {clinic}. Bill {invoiceNo}: {amount}. Paid {paid}, balance {balance}.' },
  lab: { label: 'Lab report ready', text: 'Hello {name}, your lab report {orderNo} ({tests}) from {clinic} is ready. You can collect it at the counter.' },
}

export function waTemplate(cfg: Cfg, kind: WaContext) {
  return cfg['whatsapp.tpl.' + kind] || WA_TEMPLATES[kind].text
}

export function fillTemplate(tpl: string, vars: Record<string, string | number | undefined | null>) {
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null || vars[k] === '' ? '' : String(vars[k])))
    .replace(/[ \t]+([,.])/g, '$1').replace(/ {2,}/g, ' ')
}

/** International digits for wa.me links (same rule as the server). */
export function waNumber(phone: string, countryCode = '91') {
  let d = phone.replace(/\D/g, '')
  // "+<code><number>" (foreign numbers are stored like this) already has its country code.
  if (phone.trim().startsWith('+')) return d.length >= 8 && d.length <= 15 ? d : null
  if (d.startsWith('00')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  if (d.length === 10) d = countryCode + d
  return d.length >= 11 && d.length <= 15 ? d : null
}

export function waLink(cfg: Cfg, number: string, text: string) {
  const t = encodeURIComponent(text)
  switch (cfg['whatsapp.linkTarget']) {
    case 'APP': return `whatsapp://send?phone=${number}&text=${t}`
    case 'WEB': return `https://web.whatsapp.com/send?phone=${number}&text=${t}`
    default: return `https://wa.me/${number}?text=${t}`
  }
}

/** text: a ready message (overrides the template). */
export function WhatsAppModal({ phone, patientId, context = 'general', vars = {}, text: preset, attachPdf, onClose }: {
  phone?: string | null; patientId?: number | null; context?: WaContext; vars?: Record<string, string | number | undefined | null>; text?: string
  /** The bill: its PDF goes with the message, and (online) a link to view the bill and pay by UPI is added to the text. */
  attachPdf?: { path: string; fileName: string }
  onClose: () => void
}) {
  const { cfg, toast } = useApp()
  const mode = cfg['whatsapp.mode'] === 'EVOLUTION' ? 'EVOLUTION' : 'LINK'
  const allVars = { clinic: cfg['brand.name'] ?? '', ...vars }
  const [kind, setKind] = useState<WaContext>(context)
  const name = vars.name ? String(vars.name) : undefined
  const [to, setTo] = useState(phone ?? '')
  const [text, setText] = useState(preset ?? fillTemplate(waTemplate(cfg, context), allVars))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<{ error: string; link: string } | null>(null)
  const [withPdf, setWithPdf] = useState(!!attachPdf)
  // Online: a secure link where the customer sees the bill, pays the amount due with any UPI app or downloads the PDF.
  // (An installed copy's address can't be opened from the customer's phone, so there the PDF is sent / saved instead.)
  useEffect(() => {
    if (!attachPdf || CLIENT) return
    api.billLink(attachPdf.path).then(r => {
      const url = window.location.origin + r.path
      setText(t => t.includes(url) ? t : `${t.trimEnd()}\n\nView your bill & pay by UPI: ${url}`)
    }).catch(() => {})
  }, [attachPdf?.path])
  useEffect(() => {
    if (!phone && patientId) api.patient(patientId).then(p => { if (p.phone) setTo(p.phone) }).catch(() => {})
  }, [phone, patientId])
  const number = waNumber(to, cfg['whatsapp.countryCode'] || '91')
  const pick = (k: WaContext) => { setKind(k); setText(fillTemplate(waTemplate(cfg, k), allVars)) }
  const msg: WhatsAppSendInput = { phone: to, text, patientId: patientId ?? null, context: kind, name }

  const send = async () => {
    if (!number) return
    setFailed(null)
    if (mode === 'LINK') {
      // Open first (a click is needed for the browser to allow the new tab), then record it.
      window.open(waLink(cfg, number, text), '_blank', 'noopener')
      api.whatsapp.send(msg).catch(() => {})
      if (attachPdf && withPdf) {
        // WhatsApp links can't carry files: save the printed bill so it can be dropped into the chat.
        api.openFile(attachPdf.path, attachPdf.fileName).catch(() => {})
        toast('WhatsApp opened — the bill PDF is saved in Downloads: drag it into the chat, then press Send')
      } else toast('WhatsApp opened — press Send there')
      onClose()
      return
    }
    setBusy(true)
    try {
      const attachment = mode === 'EVOLUTION' && attachPdf && withPdf
        ? { fileName: attachPdf.fileName, mimeType: 'application/pdf', base64: await api.fileBase64(attachPdf.path) } : undefined
      const r = await api.whatsapp.send({ ...msg, attachment })
      if (r.status === 'SENT') { toast('WhatsApp message sent'); onClose() }
      else if (r.status === 'QUEUED') { toast('No connection right now — the message will be sent automatically'); onClose() }
      else setFailed({ error: r.error ?? 'Not sent', link: r.link })
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }

  return (
    <Modal title="Send WhatsApp" onClose={onClose}
      footer={<><span className="small muted" style={{ marginRight: 'auto' }}>{mode === 'LINK' ? 'Opens WhatsApp on this computer' : 'Sends from your connected WhatsApp'}</span>
        <button className="btn secondary" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: '#25D366', borderColor: '#25D366' }} disabled={!number || !text.trim() || busy} onClick={send}>
          <Send size={15} /> {busy ? 'Sending…' : mode === 'LINK' ? 'Open in WhatsApp' : 'Send'}</button></>}>
      <div className="stack" style={{ gap: 12 }}>
        <label className="field">Mobile number <span className="small muted">(any number — it doesn't need to be saved)</span>
          <PhoneInput value={to} onChange={setTo} autoFocus={!phone} /></label>
        {to && !number && <div className="small" style={{ color: 'var(--bad)' }}>Enter a valid mobile number</div>}
        <label className="field">Message type
          <select value={kind} onChange={e => pick(e.target.value as WaContext)}>
            {(Object.keys(WA_TEMPLATES) as WaContext[]).map(k => <option key={k} value={k}>{WA_TEMPLATES[k].label}</option>)}
          </select></label>
        <label className="field">Message<textarea rows={6} value={text} onChange={e => setText(e.target.value)} data-no-translate /></label>
        {attachPdf && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={withPdf} onChange={e => setWithPdf(e.target.checked)} />
          {mode === 'EVOLUTION' ? 'Attach the printed bill (PDF, with UPI QR to pay)' : 'Save the printed bill (PDF, with UPI QR) to attach in WhatsApp'}</label>}
        {failed && <div className="alert bad" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div>Not sent: {failed.error}</div>
          <div><button className="btn sm secondary" onClick={() => { window.open(failed.link, '_blank', 'noopener'); onClose() }}><ExternalLink size={14} /> Send by WhatsApp link instead</button></div>
        </div>}
      </div>
    </Modal>
  )
}

/** A green WhatsApp button that opens the send dialog. */
export function WhatsAppButton({ label = 'WhatsApp', small, ...props }: {
  label?: string; small?: boolean; phone?: string | null; patientId?: number | null; context?: WaContext; vars?: Record<string, string | number | undefined | null>
  attachPdf?: { path: string; fileName: string }
}) {
  const [open, setOpen] = useState(false)
  const { enabled, can } = useApp()
  if (!enabled('WAP') || !can('WAP', 'edit')) return null
  return (
    <>
      <button type="button" className={'btn secondary' + (small ? ' sm' : '')} onClick={() => setOpen(true)} title="Send WhatsApp">
        <MessageCircle size={small ? 14 : 16} color="#25D366" /> {label}</button>
      {open && <WhatsAppModal {...props} onClose={() => setOpen(false)} />}
    </>
  )
}
