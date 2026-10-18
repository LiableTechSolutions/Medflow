import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  CheckCircle2, ExternalLink, Link2, Loader2, LogOut, MessageCircle, QrCode, RefreshCw, RotateCcw, Save, Send, Smartphone, Trash2, UserPlus, Users,
} from 'lucide-react'
import { api, Patient, WhatsAppMessage, WhatsAppSettings as Settings } from '../api'
import { useApp } from '../app/context'
import { DataTable } from '../app/DataTable'
import { fmtDate, fmtTime, PageHead, PatientPicker, Status } from '../app/ui'
import { WA_TEMPLATES, WaContext, waLink, waNumber, waTemplate } from '../app/whatsapp'

/**
 * WhatsApp module: send to one number or a list, the message log (resend failed ones), templates, and the connection
 * (free click-to-send, or the hospital's own number linked by QR through Evolution API). Same in the cloud and the
 * installed (offline) app; with a connected number, messages wait in the outbox while there is no internet.
 */
export default function WhatsApp() {
  const { isAdmin, can, cfg } = useApp()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? (can('WAP', 'edit') ? 'send' : 'messages')
  const tabs: [string, string][] = [
    ...(can('WAP', 'edit') ? [['send', 'Send']] as [string, string][] : []),
    ['messages', 'Messages'],
    ...(isAdmin ? [['templates', 'Templates'], ['connection', 'Connection']] as [string, string][] : []),
  ]
  const auto = cfg['whatsapp.mode'] === 'EVOLUTION'
  return (
    <>
      <PageHead title="WhatsApp" sub={auto ? 'Sending from your connected WhatsApp number' : 'Click to send: opens WhatsApp on this computer with the message ready'} />
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setParams({ tab: k })}>{l}</button>)}</div>
      {tab === 'send' && <SendPanel onSent={() => setParams({ tab: 'messages' })} />}
      {tab === 'messages' && <MessagesPanel />}
      {tab === 'templates' && isAdmin && <TemplatesPanel />}
      {tab === 'connection' && isAdmin && <ConnectionPanel />}
    </>
  )
}

type Rcpt = { phone: string; name?: string; patientId?: number }

/** One number, or a list built from patients and pasted numbers. {name} in the text becomes each person's name. */
function SendPanel({ onSent }: { onSent: () => void }) {
  const { cfg, toast } = useApp()
  const cc = cfg['whatsapp.countryCode'] || '91'
  const auto = cfg['whatsapp.mode'] === 'EVOLUTION'
  const [list, setList] = useState<Rcpt[]>([])
  const [one, setOne] = useState('')
  const [paste, setPaste] = useState('')
  const [pick, setPick] = useState<Patient | null>(null)
  const [kind, setKind] = useState<WaContext>('general')
  const [text, setText] = useState(waTemplate(cfg, 'general').replace('{clinic}', cfg['brand.name'] ?? ''))
  const [links, setLinks] = useState<{ phone: string; name?: string; link: string; opened?: boolean }[] | null>(null)
  const [busy, setBusy] = useState(false)

  const add = (r: Rcpt) => setList(l => l.some(x => waNumber(x.phone, cc) === waNumber(r.phone, cc)) ? l : [...l, r])
  const addPatient = (p: Patient | null) => {
    setPick(null)
    if (!p) return
    if (!p.phone) { toast(`${p.fullName} has no mobile number`, true); return }
    add({ phone: p.phone, name: p.fullName, patientId: p.id })
  }
  const addPasted = () => {
    let n = 0
    paste.split(/\n|;/).map(l => l.trim()).filter(Boolean).forEach(line => {
      // "Name, 98765 43210" or just the number
      const m = line.match(/^(.*?)[,\t ]*([+\d][\d\s-]{8,})$/)
      const phone = m ? m[2] : line, name = m && m[1] ? m[1].trim() : undefined
      if (waNumber(phone, cc)) { add({ phone, name }); n++ }
    })
    setPaste(''); toast(`Added ${n} numbers`)
  }
  const pickTpl = (k: WaContext) => { setKind(k); setText(waTemplate(cfg, k).replace('{clinic}', cfg['brand.name'] ?? '')) }

  const recipients = one.trim() ? [{ phone: one }, ...list] : list
  const valid = recipients.filter(r => waNumber(r.phone, cc))
  const send = async () => {
    // Click to send, one person: open WhatsApp straight away (browsers only allow new tabs right after a click).
    if (!auto && valid.length === 1) window.open(waLink(cfg, waNumber(valid[0].phone, cc)!, text.replace('{name}', valid[0].name ?? '')), '_blank', 'noopener')
    setBusy(true)
    try {
      const r = await api.whatsapp.sendBulk({ recipients: valid.map(x => ({ phone: x.phone, name: x.name, patientId: x.patientId })), text, context: kind })
      if (r.skipped.length) toast(`Skipped (bad number): ${r.skipped.join(', ')}`, true)
      if (r.mode === 'EVOLUTION') { toast(`${r.queued} messages are being sent`); setList([]); setOne(''); onSent() }
      else if (r.items.length === 1) { toast('WhatsApp opened — press Send there'); setOne(''); setList([]) }
      else setLinks(r.items)
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }

  if (links) return (
    <div className="card card-pad stack">
      <div className="row"><b>{links.length} messages ready.</b><span className="muted small">Open each one, press Send in WhatsApp, then come back for the next.</span>
        <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => { setLinks(null); setList([]); setOne('') }}>Done</button></div>
      <table className="tbl"><tbody>{links.map((l, i) => (
        <tr key={l.phone}><td>{i + 1}</td><td><b>{l.name ?? '—'}</b></td><td data-no-translate>+{l.phone}</td>
          <td className="right"><button className={'btn sm ' + (l.opened ? 'secondary' : '')} onClick={() => { window.open(l.link, '_blank', 'noopener'); setLinks(ls => ls!.map(x => x === l ? { ...x, opened: true } : x)) }}>
            {l.opened ? <><CheckCircle2 size={14} /> Opened</> : <><ExternalLink size={14} /> Open in WhatsApp</>}</button></td></tr>))}</tbody></table>
    </div>
  )

  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(300px, 1fr) minmax(300px, 1fr)', gap: 16, alignItems: 'start' }}>
      <div className="card card-pad stack" style={{ gap: 12 }}>
        <h3 style={{ margin: 0 }}>To</h3>
        <label className="field">Mobile number <span className="small muted">(any number — it doesn't need to be saved)</span>
          <input value={one} onChange={e => setOne(e.target.value)} placeholder="98765 43210" inputMode="tel" data-no-translate /></label>
        <div className="field"><span><Users size={14} /> Or build a list — add patients / customers</span><PatientPicker value={pick} onChange={addPatient} /></div>
        <label className="field">Paste numbers (one per line, optionally "Name, number")
          <textarea rows={3} value={paste} onChange={e => setPaste(e.target.value)} placeholder={'Asha Patil, 98765 43210\n9822012345'} data-no-translate /></label>
        <div><button className="btn sm secondary" disabled={!paste.trim()} onClick={addPasted}><UserPlus size={14} /> Add to list</button></div>
        {list.length > 0 && <div className="card" style={{ maxHeight: 260, overflow: 'auto' }}>
          <table className="tbl"><tbody>{list.map(r => (
            <tr key={r.phone}><td>{r.name ?? <span className="muted">—</span>}</td><td data-no-translate>{r.phone}</td>
              <td className="right"><button className="icon-btn" title="Remove" onClick={() => setList(l => l.filter(x => x !== r))}><Trash2 size={14} /></button></td></tr>))}</tbody></table></div>}
      </div>
      <div className="card card-pad stack" style={{ gap: 12 }}>
        <h3 style={{ margin: 0 }}>Message</h3>
        <label className="field">Message type
          <select value={kind} onChange={e => pickTpl(e.target.value as WaContext)}>
            {(Object.keys(WA_TEMPLATES) as WaContext[]).map(k => <option key={k} value={k}>{WA_TEMPLATES[k].label}</option>)}</select></label>
        <label className="field">Message <span className="small muted">({'{name}'} becomes each person's name)</span>
          <textarea rows={8} value={text} onChange={e => setText(e.target.value)} data-no-translate /></label>
        <div className="row">
          <span className="small muted">{valid.length} recipient{valid.length === 1 ? '' : 's'} · {auto ? 'sent automatically from your connected number' : 'opens WhatsApp for each one'}</span>
          <button className="btn" style={{ marginLeft: 'auto', background: '#25D366', borderColor: '#25D366' }} disabled={!valid.length || !text.trim() || busy} onClick={send}>
            <Send size={15} /> {busy ? 'Sending…' : auto ? `Send to ${valid.length}` : valid.length > 1 ? 'Prepare messages' : 'Open in WhatsApp'}</button>
        </div>
        {valid.length === 1 && !auto && <a className="small" href={waLink(cfg, waNumber(valid[0].phone, cc)!, text.replace('{name}', valid[0].name ?? ''))} target="_blank" rel="noreferrer">Preview link</a>}
      </div>
    </div>
  )
}

function MessagesPanel() {
  const { toast, isAdmin } = useApp()
  const [log, setLog] = useState<WhatsAppMessage[]>([])
  const load = useCallback(() => { api.whatsapp.messages().then(setLog) }, [])
  useEffect(() => { load() }, [load])
  // While anything is waiting in the outbox, refresh every 10 s.
  useEffect(() => {
    if (!log.some(m => m.status === 'QUEUED' || m.status === 'SENDING')) return
    const t = window.setTimeout(load, 10000)
    return () => window.clearTimeout(t)
  }, [log, load])
  const retry = async (m: WhatsAppMessage) => {
    try { const r = await api.whatsapp.retry(m.id); toast(r.status === 'SENT' ? 'Sent' : r.status === 'QUEUED' ? 'Still no connection — it will be sent automatically' : 'Not sent'); load() }
    catch (e) { toast((e as Error).message, true) }
  }
  const queued = log.filter(m => m.status === 'QUEUED').length
  return (
    <div className="card">
      <div className="card-head"><h3>Messages {isAdmin ? '' : '(sent by you)'}</h3>
        {queued > 0 && <span className="badge warn">{queued} waiting in the outbox — sent automatically when the connection is back</span>}
        <button className="btn ghost sm" onClick={load}><RefreshCw size={14} /> Refresh</button></div>
      <DataTable rows={log} rowKey={m => String(m.id)} storageKey="whatsapp-log" exportName="whatsapp-messages"
        columns={[
          { key: 'created_at', label: 'When', type: 'date', render: m => <span className="small">{fmtDate(m.created_at)} {fmtTime(m.created_at)}</span> },
          { key: 'phone', label: 'Number', render: m => <span data-no-translate>+{m.phone}</span> },
          { key: 'patient_name', label: 'Name', render: m => m.patient_name ?? <span className="muted">—</span> },
          { key: 'body', label: 'Message', render: m => <span className="small" data-no-translate title={m.body} style={{ display: 'block', maxWidth: 380, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.body}</span> },
          { key: 'context', label: 'Type', type: 'enum', hidden: true },
          { key: 'channel', label: 'Way', type: 'enum', value: m => m.channel === 'LINK' ? 'Click to send' : 'Connected number' },
          { key: 'status', label: 'Status', type: 'enum', render: m => <span title={m.error ?? ''}><Status s={m.status} /></span> },
          { key: 'sent_by', label: 'By', hidden: !isAdmin },
          { key: 'id', label: '', render: m => m.channel === 'EVOLUTION' && (m.status === 'FAILED' || m.status === 'QUEUED')
            ? <button className="btn ghost sm" onClick={e => { e.stopPropagation(); retry(m) }}><RotateCcw size={13} /> Resend</button> : null },
        ]} />
    </div>
  )
}

function TemplatesPanel() {
  const { toast, reload, cfg } = useApp()
  const [tpl, setTpl] = useState<Record<string, string>>(() =>
    Object.fromEntries((Object.keys(WA_TEMPLATES) as WaContext[]).map(k => [k, cfg['whatsapp.tpl.' + k] || WA_TEMPLATES[k].text])))
  const save = async () => {
    await api.saveConfig(Object.fromEntries(Object.entries(tpl).map(([k, v]) => ['whatsapp.tpl.' + k, v])))
    await reload(); toast('Message templates saved')
  }
  return (
    <div className="card card-pad">
      <p className="small muted" style={{ marginTop: 0 }}>Used when staff press WhatsApp on a patient, appointment, bill or lab report, and on the Send tab; they can still edit the text before sending.
        Placeholders: {'{name} {clinic} {doctor} {date} {time} {invoiceNo} {amount} {paid} {balance} {orderNo} {tests} {uhid}'}</p>
      <div className="stack" style={{ gap: 12 }}>
        {(Object.keys(WA_TEMPLATES) as WaContext[]).map(k => (
          <label key={k} className="field">{WA_TEMPLATES[k].label}
            <textarea rows={3} value={tpl[k] ?? ''} onChange={e => setTpl({ ...tpl, [k]: e.target.value })} data-no-translate /></label>))}
      </div>
      <div className="row" style={{ marginTop: 12 }}><button className="btn" onClick={save}><Save size={16} /> Save templates</button>
        <button className="btn ghost" onClick={() => setTpl(Object.fromEntries((Object.keys(WA_TEMPLATES) as WaContext[]).map(k => [k, WA_TEMPLATES[k].text])))}>Use default texts</button></div>
    </div>
  )
}

function ConnectionPanel() {
  const { toast, reload } = useApp()
  const [s, setS] = useState<Settings | null>(null)
  const [apiKey, setApiKey] = useState('')
  useEffect(() => { api.whatsapp.settings().then(setS) }, [])
  if (!s) return null
  const save = async (patch: Partial<Settings>) => {
    try {
      const r = await api.whatsapp.save({ ...patch, ...(apiKey ? { evolutionApiKey: apiKey } : {}) })
      setS(r); setApiKey(''); await reload(); toast('WhatsApp settings saved')
    } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <div className="stack">
      <div className="card card-pad">
        <h3 style={{ marginTop: 0 }}>How messages are sent</h3>
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
          {([
            ['LINK', <Link2 key="i" size={20} />, 'Click to send — free', 'MedFlow opens WhatsApp on the computer with the number and message filled in; the staff member presses Send. Nothing to set up. Works with any number, saved or not.'],
            ['EVOLUTION', <QrCode key="i" size={20} />, 'Connected number — automatic', 'Link your hospital\'s own WhatsApp number once by scanning a QR code. MedFlow then sends messages directly, without opening WhatsApp. Needs the free Evolution API server.'],
          ] as const).map(([mode, icon, title, text]) => (
            <button key={mode} type="button" className="card" onClick={() => save({ mode })}
              style={{ textAlign: 'left', padding: 16, cursor: 'pointer', borderColor: s.mode === mode ? 'var(--primary)' : undefined, boxShadow: s.mode === mode ? '0 0 0 2px var(--primary)' : undefined }}>
              <div className="row" style={{ gap: 8 }}>{icon}<b>{title}</b>{s.mode === mode && <CheckCircle2 size={16} color="var(--primary)" style={{ marginLeft: 'auto' }} />}</div>
              <div className="small muted" style={{ marginTop: 6 }}>{text}</div>
            </button>
          ))}
        </div>
        <div className="form-grid" style={{ marginTop: 14 }}>
          <label className="field">Country code for 10-digit numbers<input value={s.countryCode} onChange={e => setS({ ...s, countryCode: e.target.value })} onBlur={() => save({ countryCode: s.countryCode })} /></label>
          <label className="field">Open WhatsApp in
            <select value={s.linkTarget} onChange={e => save({ linkTarget: e.target.value as Settings['linkTarget'] })}>
              <option value="AUTO">Automatic (app if installed, else web)</option>
              <option value="APP">WhatsApp Desktop app</option>
              <option value="WEB">WhatsApp Web in the browser</option>
            </select></label>
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}><MessageCircle size={13} color="#25D366" /> Works the same in the online and the installed (offline) app.
          Click to send needs WhatsApp and internet on that computer; with a connected number, messages wait in the outbox while there is no internet and go out automatically later.</p>
      </div>
      {s.mode === 'EVOLUTION' && <EvolutionPanel s={s} setS={setS} apiKey={apiKey} setApiKey={setApiKey} save={save} />}
    </div>
  )
}

function EvolutionPanel({ s, setS, apiKey, setApiKey, save }: {
  s: Settings; setS: (s: Settings) => void; apiKey: string; setApiKey: (v: string) => void; save: (p: Partial<Settings>) => Promise<void>
}) {
  const { toast } = useApp()
  const [state, setState] = useState<{ state: string; message?: string } | null>(null)
  const [qr, setQr] = useState<{ qr: string; pairingCode: string } | null>(null)
  const [pairPhone, setPairPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const check = useCallback(() => api.whatsapp.connection().then(setState).catch(e => setState({ state: 'error', message: (e as Error).message })), [])
  useEffect(() => { if (s.evolutionUrl && s.evolutionApiKeySet) check() }, [check, s.evolutionUrl, s.evolutionApiKeySet])
  // While a QR/pairing code is shown, check every 3 s whether the phone has linked.
  useEffect(() => {
    if (!qr) return
    const t = window.setInterval(async () => {
      const r = await api.whatsapp.connection().catch(() => null)
      if (r) setState(r)
      if (r?.state === 'open') { setQr(null); toast('WhatsApp connected') }
    }, 3000)
    return () => window.clearInterval(t)
  }, [qr, toast])

  const connect = async (withPhone: boolean) => {
    setBusy(true)
    try {
      const r = await api.whatsapp.connect(withPhone ? pairPhone : undefined)
      if (r.state === 'open') { setQr(null); setState({ state: 'open' }); toast('WhatsApp is already connected') } else setQr(r)
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  const disconnect = async () => {
    try { await api.whatsapp.disconnect(); setState({ state: 'close' }); toast('WhatsApp disconnected') } catch (e) { toast((e as Error).message, true) }
  }
  const connected = state?.state === 'open'

  return (
    <div className="card card-pad">
      <div className="row" style={{ gap: 8 }}><h3 style={{ margin: 0 }}>Connected number (Evolution API)</h3>
        {state && <span className={'badge ' + (connected ? 'ok' : state.state === 'error' ? 'bad' : 'warn')} style={{ marginLeft: 'auto' }}>
          {connected ? 'Connected' : state.state === 'connecting' ? 'Waiting for scan' : state.state === 'error' ? 'Server not reachable' : state.state === 'missing' ? 'Not linked yet' : 'Not connected'}</span>}</div>
      <p className="small muted">Evolution API is a free, open-source WhatsApp server. Run it on this computer or any server (for example with Docker), then enter its address and API key here.
        Messages go out from your own WhatsApp number, so patients see your hospital's name and can reply on your phone.</p>
      <div className="form-grid">
        <label className="field">Server address<input value={s.evolutionUrl} onChange={e => setS({ ...s, evolutionUrl: e.target.value })} placeholder="http://localhost:8080" data-no-translate /></label>
        <label className="field">API key {s.evolutionApiKeySet && <span className="small muted">(saved {s.evolutionApiKeyHint} — leave empty to keep)</span>}
          <input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)} autoComplete="off" /></label>
        <label className="field">Instance name<input value={s.evolutionInstance} onChange={e => setS({ ...s, evolutionInstance: e.target.value })} data-no-translate /></label>
      </div>
      <div className="row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
        <button className="btn secondary" onClick={() => save({ evolutionUrl: s.evolutionUrl, evolutionInstance: s.evolutionInstance }).then(check)}><Save size={16} /> Save server</button>
        {!connected && <button className="btn" disabled={busy || !s.evolutionUrl || !(s.evolutionApiKeySet || apiKey)} onClick={() => connect(false)}>
          {busy ? <Loader2 size={16} className="spin" /> : <QrCode size={16} />} Connect WhatsApp (scan QR)</button>}
        {connected && <button className="btn secondary" onClick={disconnect}><LogOut size={16} /> Disconnect number</button>}
        <button className="btn ghost" onClick={check}><RefreshCw size={14} /> Check status</button>
      </div>
      {state?.state === 'error' && <div className="alert bad" style={{ marginTop: 12 }}>{state.message}</div>}

      {qr && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, marginTop: 16 }}>
          <div className="card" style={{ padding: 16, textAlign: 'center' }}>
            {qr.qr ? <img src={qr.qr.startsWith('data:') ? qr.qr : 'data:image/png;base64,' + qr.qr} alt="WhatsApp QR code" style={{ width: 240, height: 240 }} />
              : <div className="muted small" style={{ padding: 40 }}>No QR code — use the pairing code.</div>}
            {qr.pairingCode && <div style={{ marginTop: 8 }}>Pairing code <b style={{ fontFamily: 'monospace', fontSize: 20, letterSpacing: 2 }} data-no-translate>{qr.pairingCode}</b></div>}
          </div>
          <div className="stack small" style={{ gap: 8 }}>
            <b>On the hospital's phone:</b>
            <div>1. Open WhatsApp → <b>Settings</b> (or ⋮ menu) → <b>Linked devices</b> → <b>Link a device</b>.</div>
            <div>2. Point the phone at this QR code. This page updates by itself when it's linked.</div>
            <div className="muted">The QR code changes every ~30 seconds; press Connect again if it expires.</div>
            <div style={{ marginTop: 8 }}><b><Smartphone size={14} /> Can't scan?</b> Link with the phone number instead (WhatsApp → Linked devices → Link with phone number):</div>
            <div className="row"><input value={pairPhone} onChange={e => setPairPhone(e.target.value)} placeholder="98765 43210" style={{ maxWidth: 180 }} />
              <button className="btn sm secondary" disabled={pairPhone.replace(/\D/g, '').length < 10 || busy} onClick={() => connect(true)}>Get pairing code</button></div>
          </div>
        </div>
      )}
    </div>
  )
}
