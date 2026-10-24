import { useEffect, useState } from 'react'
import { CloudUpload, Copy, Download, KeyRound, Mail, MessageSquare, Plus, RefreshCw, RotateCcw, Save, Send, Trash2, Webhook } from 'lucide-react'
import { api, ApiKeyRow, AuditRow, MessagingSettings, OnlineSettings, OutboxMessage, PaymentSettings, WebhookInfo } from '../api'
import { useApp } from '../app/context'
import { DataTable } from '../app/DataTable'
import { when } from '../app/extras'
import { Modal, Status, today } from '../app/ui'

// ---------------- Email & SMS

export function MessagingPanel() {
  const { toast } = useApp()
  const [s, setS] = useState<MessagingSettings | null>(null)
  const [f, setF] = useState<Record<string, string>>({})
  const [testTo, setTestTo] = useState({ EMAIL: '', SMS: '' })
  const [log, setLog] = useState<OutboxMessage[]>([])
  const load = () => { api.messagingSettings().then(x => { setS(x); setF(Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v === 'string')) as Record<string, string>) }); api.outbox().then(setLog) }
  useEffect(() => { load() }, [])
  if (!s) return null
  const v = (k: string) => f[k] ?? ''
  const set = (k: string, val: string) => setF({ ...f, [k]: val })
  const save = async () => { try { setS(await api.saveMessaging(f)); setF(x => ({ ...x, 'email.password': '', 'sms.apiKey': '', 'sms.authToken': '' })); toast('Saved') } catch (e) { toast((e as Error).message, true) } }
  const test = async (ch: 'EMAIL' | 'SMS') => {
    try { const r = await api.testMessaging(ch, testTo[ch]); toast(r.status === 'SENT' ? 'Test sent' : r.status === 'QUEUED' ? 'Server not reachable — queued' : 'Failed: ' + (r.error ?? ''), r.status !== 'SENT'); api.outbox().then(setLog) }
    catch (e) { toast((e as Error).message, true) }
  }
  const provider = v('sms.provider')
  return (
    <div className="stack">
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 16 }}>
        <div className="card card-pad stack" style={{ gap: 10 }}>
          <div className="row"><Mail size={18} /><h3 style={{ margin: 0 }}>Email (SMTP)</h3><span className={'badge ' + (s.emailReady ? 'ok' : '')} style={{ marginLeft: 'auto' }}>{s.emailReady ? 'Set up' : 'Not set up'}</span></div>
          <div className="small muted">Your own email account sends receipts, bills (PDF), reminders and password codes. Gmail: smtp.gmail.com, port 587, STARTTLS, with an app password.</div>
          <div className="form-grid">
            <label className="field">SMTP server<input value={v('email.host')} onChange={e => set('email.host', e.target.value)} placeholder="smtp.gmail.com" /></label>
            <label className="field">Port<input value={v('email.port')} onChange={e => set('email.port', e.target.value)} placeholder="587" /></label>
            <label className="field">Security<select value={v('email.security') || 'STARTTLS'} onChange={e => set('email.security', e.target.value)}><option>STARTTLS</option><option>SSL</option><option>NONE</option></select></label>
            <label className="field">Username<input value={v('email.username')} onChange={e => set('email.username', e.target.value)} autoComplete="off" /></label>
            <label className="field">Password {s['email.passwordSet'] && <span className="small muted">(saved — leave empty to keep)</span>}<input type="password" value={v('email.password')} onChange={e => set('email.password', e.target.value)} autoComplete="new-password" /></label>
            <label className="field">From address<input value={v('email.from')} onChange={e => set('email.from', e.target.value)} placeholder="billing@yourclinic.in" /></label>
            <label className="field">From name<input value={v('email.fromName')} onChange={e => set('email.fromName', e.target.value)} /></label>
          </div>
          <div className="row"><input placeholder="Send a test to…" value={testTo.EMAIL} onChange={e => setTestTo({ ...testTo, EMAIL: e.target.value })} style={{ flex: 1 }} />
            <button className="btn sm secondary" disabled={!testTo.EMAIL.includes('@')} onClick={() => test('EMAIL')}><Send size={13} /> Test</button></div>
        </div>
        <div className="card card-pad stack" style={{ gap: 10 }}>
          <div className="row"><MessageSquare size={18} /><h3 style={{ margin: 0 }}>SMS</h3><span className={'badge ' + (s.smsReady ? 'ok' : '')} style={{ marginLeft: 'auto' }}>{s.smsReady ? 'Set up' : 'Not set up'}</span></div>
          <div className="small muted">For one-time codes and reminders. In India, SMS templates must be registered on DLT with your provider.</div>
          <div className="form-grid">
            <label className="field full">Provider<select value={provider} onChange={e => set('sms.provider', e.target.value)}>
              <option value="">Not set up</option><option value="FAST2SMS">Fast2SMS</option><option value="TWILIO">Twilio</option><option value="CUSTOM">Other gateway (MSG91, Textlocal …) by URL</option></select></label>
            {provider === 'FAST2SMS' && <label className="field full">API key {s['sms.apiKeySet'] && <span className="small muted">(saved)</span>}<input type="password" value={v('sms.apiKey')} onChange={e => set('sms.apiKey', e.target.value)} autoComplete="off" /></label>}
            {provider === 'TWILIO' && <>
              <label className="field">Account SID<input value={v('sms.accountSid')} onChange={e => set('sms.accountSid', e.target.value)} /></label>
              <label className="field">Auth token {s['sms.authTokenSet'] && <span className="small muted">(saved)</span>}<input type="password" value={v('sms.authToken')} onChange={e => set('sms.authToken', e.target.value)} autoComplete="off" /></label>
              <label className="field">From number<input value={v('sms.sender')} onChange={e => set('sms.sender', e.target.value)} placeholder="+1…" /></label></>}
            {provider === 'CUSTOM' && <>
              <label className="field full">Gateway URL (GET) <span className="small muted">— use {'{to} {message} {sender} {key}'}</span>
                <input value={v('sms.urlTemplate')} onChange={e => set('sms.urlTemplate', e.target.value)} placeholder="https://api.gateway.in/send?apikey={key}&sender={sender}&to={to}&text={message}" /></label>
              <label className="field">Sender ID<input value={v('sms.sender')} onChange={e => set('sms.sender', e.target.value)} /></label>
              <label className="field">API key {s['sms.apiKeySet'] && <span className="small muted">(saved)</span>}<input type="password" value={v('sms.apiKey')} onChange={e => set('sms.apiKey', e.target.value)} autoComplete="off" /></label></>}
          </div>
          <div className="row"><input placeholder="Mobile number for a test" value={testTo.SMS} onChange={e => setTestTo({ ...testTo, SMS: e.target.value })} style={{ flex: 1 }} />
            <button className="btn sm secondary" disabled={testTo.SMS.replace(/\D/g, '').length < 10} onClick={() => test('SMS')}><Send size={13} /> Test</button></div>
        </div>
      </div>
      <div><button className="btn" onClick={save}><Save size={16} /> Save email & SMS settings</button></div>
      <DataTable rows={log} rowKey={m => String(m.id)} storageKey="outbox" exportName="emails_sms" title="Emails & SMS sent"
        columns={[
          { key: 'created_at', label: 'When', type: 'date', render: m => <span className="small">{when(m.created_at)}</span> },
          { key: 'channel', label: 'Type', type: 'enum' },
          { key: 'recipient', label: 'To' },
          { key: 'subject', label: 'Subject', render: m => m.subject ?? <span className="small muted" data-no-translate>{m.body.slice(0, 60)}</span> },
          { key: 'attachment', label: 'Attachment', hidden: true },
          { key: 'status', label: 'Status', type: 'enum', render: m => <span title={m.error ?? ''}><Status s={m.status} /></span> },
          { key: 'sent_by', label: 'By', hidden: true },
          { key: 'id', label: '', render: m => m.status !== 'SENT' ? <button className="btn ghost sm" onClick={async () => { await api.retryMessage(m.id); api.outbox().then(setLog) }}><RotateCcw size={13} /> Resend</button> : null },
        ]} />
    </div>
  )
}

// ---------------- Payments

export function PaymentsPanel() {
  const { toast, reload } = useApp()
  const [s, setS] = useState<PaymentSettings | null>(null)
  useEffect(() => { api.paymentSettings().then(setS) }, [])
  if (!s) return null
  const save = async () => {
    try { setS(await api.savePayments(s)); await reload(); toast('Payment settings saved') } catch (e) { toast((e as Error).message, true) }
  }
  const hook = window.location.origin + s.webhookPath
  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 16 }}>
      <div className="card card-pad stack" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>UPI (free)</h3>
        <div className="small muted">Your UPI ID shows as a QR code on bills with an amount due, and is printed on PDF bills. Customers scan with any UPI app; staff record the payment as UPI.</div>
        <label className="field">UPI ID<input value={s.upiId} onChange={e => setS({ ...s, upiId: e.target.value })} placeholder="clinic@okicici" /></label>
        <label className="field">Name shown to the payer<input value={s.upiName} onChange={e => setS({ ...s, upiName: e.target.value })} /></label>
      </div>
      <div className="card card-pad stack" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>Online payment links (Razorpay)</h3>
        <div className="small muted">Send a payment link for any bill; it is marked paid automatically. Needs internet. Keys: Razorpay Dashboard → Account & Settings → API keys.</div>
        <label className="field">Key ID<input value={s.razorpayKeyId} onChange={e => setS({ ...s, razorpayKeyId: e.target.value })} placeholder="rzp_live_…" /></label>
        <label className="field">Key secret {s.razorpayKeySecretSet && <span className="small muted">(saved — leave empty to keep)</span>}<input type="password" value={s.razorpayKeySecret ?? ''} onChange={e => setS({ ...s, razorpayKeySecret: e.target.value })} autoComplete="new-password" /></label>
        <label className="field">Webhook secret {s.webhookSecretSet && <span className="small muted">(saved)</span>}<input type="password" value={s.webhookSecret ?? ''} onChange={e => setS({ ...s, webhookSecret: e.target.value })} autoComplete="new-password" /></label>
        <div className="small">Webhook URL for Razorpay (event <code>payment_link.paid</code>):<div className="row" style={{ gap: 6 }}><code data-no-translate style={{ wordBreak: 'break-all' }}>{hook}</code>
          <button className="icon-btn" title="Copy" onClick={() => navigator.clipboard?.writeText(hook)}><Copy size={13} /></button></div>
          <span className="muted">The installed (offline) app can't receive webhooks — staff press "Check" on the link instead.</span></div>
      </div>
      <div><button className="btn" onClick={save}><Save size={16} /> Save payment settings</button></div>
    </div>
  )
}

// ---------------- Developers: API keys + webhooks

export function DevelopersPanel() {
  const { toast } = useApp()
  const [keys, setKeys] = useState<ApiKeyRow[]>([])
  const [hooks, setHooks] = useState<WebhookInfo | null>(null)
  const [newKey, setNewKey] = useState<{ name: string; scope: string } | null>(null)
  const [shown, setShown] = useState<string | null>(null)
  const [newHook, setNewHook] = useState<{ url: string; events: string[] } | null>(null)
  useEffect(() => { api.apiKeys().then(setKeys); api.webhooks().then(setHooks) }, [])
  const createKey = async () => {
    if (!newKey) return
    try { const r = await api.createApiKey(newKey.name, newKey.scope); setKeys(r.keys); setShown(r.key); setNewKey(null) } catch (e) { toast((e as Error).message, true) }
  }
  const addHook = async () => {
    if (!newHook) return
    try { setHooks(await api.addWebhook(newHook.url, newHook.events)); setNewHook(null); toast('Webhook added') } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <div className="stack">
      <div className="card">
        <div className="card-head"><h3><KeyRound size={15} style={{ verticalAlign: -2 }} /> API keys</h3>
          <a className="btn ghost sm" href="/api-docs/ui" target="_blank" rel="noreferrer">API documentation</a>
          <button className="btn sm" onClick={() => setNewKey({ name: '', scope: 'read' })}><Plus size={14} /> New key</button></div>
        <div className="small muted" style={{ padding: '0 16px 8px' }}>Let other software (a lab machine, accounting, your own app) use MedFlow's API. Send the key in the <code>X-Api-Key</code> header.</div>
        <table className="tbl"><tbody>{keys.map(k => (
          <tr key={k.id}><td><b>{k.name}</b><div className="small muted mono" data-no-translate>mf_{k.prefix}_…</div></td><td><span className="badge">{k.scope === 'read' ? 'Read only' : 'Read & write'}</span></td>
            <td className="small muted">created {when(k.created_at)}<br />last used {when(k.last_used)}</td>
            <td className="right">{k.revoked_at ? <span className="badge bad">Revoked</span> : <button className="btn ghost sm" onClick={async () => { if (window.confirm(`Revoke ${k.name}? Software using it stops working.`)) setKeys(await api.revokeApiKey(k.id)) }}><Trash2 size={13} /> Revoke</button>}</td></tr>))}
          {keys.length === 0 && <tr><td className="muted small">No API keys yet.</td></tr>}</tbody></table>
      </div>
      <div className="card">
        <div className="card-head"><h3><Webhook size={15} style={{ verticalAlign: -2 }} /> Webhooks</h3><button className="btn sm" onClick={() => setNewHook({ url: '', events: ['*'] })}><Plus size={14} /> Add webhook</button></div>
        <div className="small muted" style={{ padding: '0 16px 8px' }}>MedFlow POSTs JSON to your URL when things happen, signed with the endpoint's secret (header <code>X-MedFlow-Signature: sha256=…</code>). Failed deliveries are retried.</div>
        <table className="tbl"><tbody>{hooks?.endpoints.map(h => (
          <tr key={h.id}><td><b data-no-translate>{h.url}</b><div className="small muted">{h.events === '*' ? 'All events' : h.events.split(',').join(', ')}</div>
            <div className="small muted">Secret <code data-no-translate>{h.secret}</code></div></td>
            <td className="right"><button className="btn ghost sm" onClick={async () => { const r = await api.testWebhook(h.id); setHooks(r); toast(r.testStatus === 'DELIVERED' ? 'Test delivered' : 'Test failed — see the log below', r.testStatus !== 'DELIVERED') }}><Send size={13} /> Test</button>
              <button className="btn ghost sm" onClick={async () => { if (window.confirm('Delete this webhook?')) setHooks(await api.deleteWebhook(h.id)) }}><Trash2 size={13} /></button></td></tr>))}
          {hooks?.endpoints.length === 0 && <tr><td className="muted small">No webhooks yet.</td></tr>}</tbody></table>
        {hooks && hooks.deliveries.length > 0 && <DataTable rows={hooks.deliveries} rowKey={d => String(d.id)} storageKey="webhook-log" exportName="webhook_deliveries" title="Recent deliveries"
          columns={[
            { key: 'created_at', label: 'When', type: 'date', render: d => <span className="small">{when(d.created_at)}</span> },
            { key: 'event', label: 'Event', type: 'enum' }, { key: 'url', label: 'URL', hidden: true },
            { key: 'status', label: 'Status', type: 'enum', render: d => <span title={d.error ?? ''}><Status s={d.status} /></span> },
            { key: 'response_code', label: 'Response', type: 'number' }, { key: 'attempts', label: 'Tries', type: 'number' },
          ]} />}
      </div>
      {newKey && (
        <Modal title="New API key" onClose={() => setNewKey(null)} footer={<><button className="btn secondary" onClick={() => setNewKey(null)}>Cancel</button><button className="btn" disabled={!newKey.name.trim()} onClick={createKey}>Create key</button></>}>
          <div className="form-grid">
            <label className="field full">Name (who / what uses it)<input value={newKey.name} onChange={e => setNewKey({ ...newKey, name: e.target.value })} autoFocus placeholder="e.g. Lab analyser, Tally export" /></label>
            <label className="field full">Access<select value={newKey.scope} onChange={e => setNewKey({ ...newKey, scope: e.target.value })}><option value="read">Read only</option><option value="read_write">Read & write</option></select></label>
          </div>
        </Modal>
      )}
      {shown && (
        <Modal title="Your new API key" onClose={() => setShown(null)} footer={<button className="btn" onClick={() => setShown(null)}>Done</button>}>
          <div className="stack" style={{ gap: 10 }}>
            <div className="alert warn">Copy it now — it is shown only once. Anyone with this key can use the API.</div>
            <div className="row" style={{ gap: 6 }}><code data-no-translate style={{ wordBreak: 'break-all', flex: 1 }}>{shown}</code><button className="icon-btn" onClick={() => navigator.clipboard?.writeText(shown).then(() => toast('Copied'))}><Copy size={14} /></button></div>
          </div>
        </Modal>
      )}
      {newHook && hooks && (
        <Modal title="Add webhook" onClose={() => setNewHook(null)} footer={<><button className="btn secondary" onClick={() => setNewHook(null)}>Cancel</button><button className="btn" disabled={!newHook.url.trim()} onClick={addHook}>Add</button></>}>
          <div className="stack" style={{ gap: 10 }}>
            <label className="field">URL<input value={newHook.url} onChange={e => setNewHook({ ...newHook, url: e.target.value })} placeholder="https://your-app.example.com/medflow" autoFocus /></label>
            <div className="field">Events
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={newHook.events.includes('*')} onChange={e => setNewHook({ ...newHook, events: e.target.checked ? ['*'] : [] })} /> All events</label>
              {!newHook.events.includes('*') && hooks.events.map(ev => (
                <label key={ev} className="row small" style={{ gap: 6 }}><input type="checkbox" checked={newHook.events.includes(ev)}
                  onChange={e => setNewHook({ ...newHook, events: e.target.checked ? [...newHook.events, ev] : newHook.events.filter(x => x !== ev) })} /> <code>{ev}</code></label>))}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

// ---------------- Audit log

export function AuditPanel() {
  const [from, setFrom] = useState(new Date(Date.now() - 6 * 86400000).toLocaleDateString('en-CA'))
  const [to, setTo] = useState(today())
  const [rows, setRows] = useState<AuditRow[]>([])
  const [open, setOpen] = useState<AuditRow | null>(null)
  useEffect(() => { api.audit({ from, to }).then(setRows) }, [from, to])
  const pretty = (j?: string) => { if (!j) return '—'; try { return JSON.stringify(JSON.parse(j), null, 2) } catch { return j } }
  return (
    <>
      <DataTable rows={rows} rowKey={r => String(r.id)} storageKey="audit" exportName="audit_log" title="Audit log — every change, who and when" onRowClick={setOpen}
        toolbar={<div className="row small"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /><span className="muted">to</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></div>}
        columns={[
          { key: 'at', label: 'When', type: 'date', render: r => <span className="small">{when(r.at)}</span> },
          { key: 'user_email', label: 'Who', type: 'enum' },
          { key: 'action', label: 'Action', type: 'enum', value: r => ({ POST: 'Added / did', PUT: 'Changed', PATCH: 'Changed', DELETE: 'Deleted', LOGIN: 'Sign-in', LOGOUT: 'Sign-out' } as Record<string, string>)[r.action] ?? r.action },
          { key: 'entity', label: 'Record', type: 'enum' },
          { key: 'entity_id', label: 'ID' },
          { key: 'path', label: 'Path', hidden: true },
          { key: 'status', label: 'Result', type: 'enum', value: r => r.status < 400 ? 'OK' : 'Refused (' + r.status + ')', render: r => <span className={'badge ' + (r.status < 400 ? 'ok' : 'bad')}>{r.status < 400 ? 'OK' : r.status}</span> },
          { key: 'ip', label: 'From', hidden: true },
        ]} />
      {open && (
        <Modal title={`${open.action} ${open.entity ?? ''} ${open.entity_id ?? ''}`} wide onClose={() => setOpen(null)}>
          <div className="small muted" style={{ marginBottom: 8 }}>{when(open.at)} · {open.user_email ?? '—'} · {open.path} · result {open.status} · {open.ip}</div>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 10 }}>
            {[['Before', open.before_json], ['After', open.after_json], ['Sent', open.request]].map(([k, v]) => (
              <div key={k}><b className="small">{k}</b><pre data-no-translate style={{ fontSize: 11, background: 'var(--surface-2)', padding: 8, borderRadius: 6, maxHeight: 320, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{pretty(v)}</pre></div>))}
          </div>
        </Modal>
      )}
    </>
  )
}

// ---------------- Installed app: updates & cloud backup

export function OnlinePanel() {
  const { toast } = useApp()
  const [s, setS] = useState<OnlineSettings | null>(null)
  const [url, setUrl] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState('')
  const [backups, setBackups] = useState<{ id: number; created_at: string; size_bytes: number; installation_id: string }[] | null>(null)
  const [restore, setRestore] = useState<{ id: number; password: string } | null>(null)
  const load = () => api.online.settings().then(x => { setS(x); setUrl(x.vendorUrl) })
  useEffect(() => { load() }, [])
  if (!s) return null
  const act = async (name: string, f: () => Promise<unknown>) => { setBusy(name); try { await f() } catch (e) { toast((e as Error).message, true) } finally { setBusy(''); load() } }
  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 16, marginTop: 16 }}>
      <div className="card card-pad stack" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}><RefreshCw size={16} style={{ verticalAlign: -2 }} /> Updates</h3>
        <div className="small">This version: <b>{s.currentVersion}</b>{s.latest?.version ? <> · latest: <b>{s.latest.version}</b></> : null}</div>
        <label className="field">MedFlow server address<div className="row" style={{ gap: 6 }}><input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://medflow.yourcompany.com" style={{ flex: 1 }} />
          <button className="btn sm secondary" onClick={() => act('save', () => api.online.save({ vendorUrl: url }))}>Save</button></div></label>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.autoCheck} onChange={e => act('auto', () => api.online.save({ autoCheck: e.target.checked }))} /> Check for updates automatically when online</label>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button className="btn sm secondary" disabled={!!busy || !s.vendorUrl} onClick={() => act('check', async () => { const r = await api.online.check(); toast(r.available ? `Version ${r.latest} is available` : 'You have the latest version') })}>Check now</button>
          {s.latest?.version && s.latest.version !== s.currentVersion && !s.downloaded && <button className="btn sm" disabled={!!busy} onClick={() => act('dl', async () => { const r = await api.online.download(); toast(`Version ${r.downloaded} downloaded and verified`) })}><Download size={13} /> {busy === 'dl' ? 'Downloading…' : `Download ${s.latest.version}`}</button>}
          {s.downloaded && <button className="btn sm" disabled={!!busy || !s.canInstall} onClick={() => { if (window.confirm(`Install version ${s.downloaded}? MedFlow closes for about a minute and opens again. Data is not touched.`)) act('install', async () => { await api.online.install(); toast('Installing — MedFlow will restart') }) }}>Install {s.downloaded} &amp; restart</button>}
        </div>
        {s.latest?.notes && <div className="small muted" data-no-translate>{s.latest.notes}</div>}
        {!s.canInstall && <div className="small muted">Install works in the Windows app; here you can still download and verify.</div>}
      </div>
      <div className="card card-pad stack" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}><CloudUpload size={16} style={{ verticalAlign: -2 }} /> Cloud backup</h3>
        <div className="small muted">Once a day when online, the database is encrypted on this PC with your backup password and kept on the MedFlow server (last 14). MedFlow can't read it. Keep the password safe — without it a backup can't be restored.</div>
        <label className="field">Backup password {s.backupPasswordSet && <span className="small muted">(set — enter a new one to change)</span>}
          <div className="row" style={{ gap: 6 }}><input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" style={{ flex: 1 }} />
            <button className="btn sm secondary" disabled={pw.length < 8} onClick={() => act('pw', async () => { await api.online.save({ backupPassword: pw }); setPw(''); toast('Backup password saved') })}>Save</button></div></label>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.backupEnabled} disabled={!s.backupPasswordSet} onChange={e => act('en', () => api.online.save({ backupEnabled: e.target.checked }))} /> Back up to the cloud every day</label>
        <div className="small">Last backup: <b>{s.lastBackup ? when(s.lastBackup) : 'never'}</b>{s.lastBackupError && <span style={{ color: 'var(--bad)' }}> · {s.lastBackupError}</span>}</div>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn sm" disabled={!!busy || !s.backupPasswordSet || !s.vendorUrl} onClick={() => act('now', async () => { const r = await api.online.backupNow(); toast(`Backed up (${Math.round(r.size / 1024)} KB)`) })}><CloudUpload size={13} /> {busy === 'now' ? 'Backing up…' : 'Back up now'}</button>
          <button className="btn sm secondary" disabled={!!busy || !s.vendorUrl} onClick={() => act('list', async () => setBackups(await api.online.backups()))}>Restore…</button>
        </div>
        {backups && <table className="tbl"><tbody>{backups.map(b => (
          <tr key={b.id}><td className="small">{when(b.created_at)}<div className="muted">{Math.round(b.size_bytes / 1024)} KB · {b.installation_id}</div></td>
            <td className="right"><button className="btn ghost sm" onClick={() => setRestore({ id: b.id, password: '' })}><RotateCcw size={13} /> Restore</button></td></tr>))}
          {backups.length === 0 && <tr><td className="small muted">No cloud backups yet.</td></tr>}</tbody></table>}
      </div>
      {restore && (
        <Modal title="Restore this backup?" onClose={() => setRestore(null)} footer={<><button className="btn secondary" onClick={() => setRestore(null)}>Cancel</button>
          <button className="btn" disabled={!restore.password} onClick={() => act('restore', async () => { const r = await api.online.restore(restore.id, restore.password); setRestore(null); toast(r.message) })}>Restore</button></>}>
          <div className="stack" style={{ gap: 10 }}>
            <div className="alert warn">Everything entered since that backup will be replaced. The current database is kept beside it as a safety copy.</div>
            <label className="field">Backup password<input type="password" value={restore.password} onChange={e => setRestore({ ...restore, password: e.target.value })} autoFocus /></label>
          </div>
        </Modal>
      )}
    </div>
  )
}
