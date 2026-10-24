import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BellRing, Megaphone, MessageSquareHeart, Plus, Send, Smile, Sparkles } from 'lucide-react'
import { api, Campaign, Patient, Row } from '../api'
import { useApp } from '../app/context'
import { DataTable } from '../app/DataTable'
import { Empty, fmtDate, fmtTime, Modal, PageHead, PatientPicker, Stat } from '../app/ui'

const CHANNELS = ['WHATSAPP', 'SMS', 'EMAIL']

function Campaigns() {
  const { toast, can, cfg, enabled } = useApp()
  const [list, setList] = useState<Campaign[]>([])
  const [aud, setAud] = useState<{ key: string; label: string; count: number }[]>([])
  const [edit, setEdit] = useState<Campaign | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.crm.campaigns().then(setList); api.crm.audiences().then(setAud) }, [])
  const save = async () => { if (!edit) return; try { setList(await api.crm.saveCampaign(edit)); setEdit(null); toast('Campaign saved') } catch (e) { toast((e as Error).message, true) } }
  const send = async (c: Campaign) => {
    if (!confirm(`Queue "${c.name}" to ${aud.find(a => a.key === c.audience)?.count ?? 0} patients?`)) return
    try { const r = await api.crm.send(c.id!); setList(await api.crm.campaigns()); toast(`${r.queued} messages queued`) } catch (e) { toast((e as Error).message, true) }
  }
  const aiWrite = async () => {
    if (!edit) return
    setBusy(true)
    try { const r = await api.ai.draftMessage(edit.name || 'health check-up offer', edit.channel); setEdit({ ...edit, message: r.text }); toast(r.engine === 'claude' ? 'Drafted by Claude — review it' : 'Template draft inserted') }
    catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  const sample = (m: string) => m.replace(/\{name\}/g, 'Ananya').replace(/\{fullName\}/g, 'Ananya Desai').replace(/\{clinic\}/g, cfg['brand.name'] ?? 'our clinic')
  const editable = can('CRM', 'edit')
  return (
    <>
      <DataTable rows={list} rowKey={c => c.id!} storageKey="crm-campaigns" title="Campaigns" onRowClick={c => editable && c.status === 'DRAFT' && setEdit(c)}
        actions={editable && <button className="btn sm" onClick={() => setEdit({ name: '', channel: 'WHATSAPP', audience: 'ALL', message: 'Hi {name}, ', status: 'DRAFT', recipients: 0 })}><Plus size={14} /> New campaign</button>}
        columns={[
          { key: 'name', label: 'Campaign', render: c => <><b>{c.name}</b><div className="small muted" style={{ maxWidth: 420, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.message}</div></> },
          { key: 'channel', label: 'Channel', type: 'enum', render: c => <span className="badge">{c.channel.toLowerCase()}</span> },
          { key: 'audience', label: 'Audience', type: 'enum', value: c => aud.find(a => a.key === c.audience)?.label ?? c.audience },
          { key: 'recipients', label: 'Sent to', type: 'number' },
          { key: 'sentAt', label: 'Sent', type: 'date' },
          { key: 'status', label: 'Status', type: 'enum', render: c => <span className={'badge ' + (c.status === 'SENT' ? 'ok' : '')}>{c.status.toLowerCase()}</span> },
          { key: 'act', label: '', filterable: false, value: () => '', render: c => c.status === 'DRAFT' && editable ? <button className="btn sm" onClick={e => { e.stopPropagation(); send(c) }}><Send size={13} /> Send</button> : null },
        ]} />
      {edit && (
        <Modal title={edit.id ? 'Edit campaign' : 'New campaign'} wide onClose={() => setEdit(null)} footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save draft</button></>}>
          <div className="split" style={{ ['--cols' as string]: '1.3fr 1fr' }}>
            <div className="form-grid">
              <label className="field full">Campaign name / purpose<input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Diabetes awareness week" /></label>
              <label className="field">Channel<select value={edit.channel} onChange={e => setEdit({ ...edit, channel: e.target.value })}>{CHANNELS.map(c => <option key={c}>{c}</option>)}</select></label>
              <label className="field">Audience<select value={edit.audience} onChange={e => setEdit({ ...edit, audience: e.target.value })}>{aud.map(a => <option key={a.key} value={a.key}>{a.label} ({a.count})</option>)}</select></label>
              <label className="field full">Message<textarea rows={6} value={edit.message} onChange={e => setEdit({ ...edit, message: e.target.value })} />
                <span className="small muted" style={{ fontWeight: 400 }}>Placeholders: {'{name}'} {'{fullName}'} {'{clinic}'} · {edit.message.length} characters{edit.channel === 'SMS' && edit.message.length > 160 ? ` · ${Math.ceil(edit.message.length / 153)} SMS parts` : ''}</span></label>
              {enabled('AIX') && <button className="btn secondary sm" disabled={busy} onClick={aiWrite} style={{ justifySelf: 'start' }}><Sparkles size={14} /> {busy ? 'Writing…' : 'Write with AI'}</button>}
            </div>
            <div className="stack">
              <b className="small muted">Preview</b>
              <div style={{ background: edit.channel === 'WHATSAPP' ? '#e7f6e7' : '#eef2f6', borderRadius: 14, padding: 14 }}>
                <div style={{ background: '#fff', borderRadius: 10, padding: '10px 12px', boxShadow: '0 1px 2px rgba(0,0,0,.08)', whiteSpace: 'pre-wrap' }}>{sample(edit.message)}</div>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

function Reminders() {
  const { toast, can } = useApp()
  const [d, setD] = useState<{ appointments: Row[]; followUps: Row[]; outbox: Row[] } | null>(null)
  const [channel, setChannel] = useState('WHATSAPP')
  const load = () => api.crm.reminders().then(setD)
  useEffect(() => { load() }, [])
  if (!d) return null
  const due = d.appointments.length + d.followUps.length
  return (
    <div className="stack">
      <div className="card card-pad row">
        <BellRing size={20} color="var(--primary)" /><div><b>{due} reminders due</b><div className="small muted">{d.appointments.length} appointments tomorrow · {d.followUps.length} follow-ups in the next 3 days</div></div>
        <span className="spacer" />
        <select value={channel} onChange={e => setChannel(e.target.value)}>{CHANNELS.filter(c => c !== 'EMAIL').map(c => <option key={c}>{c}</option>)}</select>
        {can('CRM', 'edit') && <button className="btn" disabled={!due} onClick={async () => { const r = await api.crm.sendReminders(channel); toast(`${r.queued} reminders queued`); load() }}><Send size={15} /> Send all</button>}
      </div>
      <div className="grid g2">
        <div className="card"><div className="card-head"><h3>Appointments tomorrow</h3></div>
          <table className="tbl"><tbody>{d.appointments.map(a => <tr key={String(a.id)}><td><b>{String(a.full_name)}</b><div className="small muted">{String(a.phone)}</div></td><td className="small">{String(a.start_time)} · {String(a.doctor)}</td></tr>)}</tbody></table>
          {!d.appointments.length && <Empty text="Nothing pending." />}</div>
        <div className="card"><div className="card-head"><h3>Follow-ups due</h3></div>
          <table className="tbl"><tbody>{d.followUps.map(f => <tr key={String(f.id)}><td><b>{String(f.full_name)}</b><div className="small muted">{String(f.diagnosis ?? '')}</div></td><td className="small">{fmtDate(String(f.follow_up))} · {String(f.doctor)}</td></tr>)}</tbody></table>
          {!d.followUps.length && <Empty text="No follow-ups due." />}</div>
      </div>
      <DataTable rows={d.outbox} rowKey={m => String(m.id)} storageKey="crm-outbox" title="Message outbox" emptyText="No messages yet."
        columns={[
          { key: 'created_at', label: 'Queued', type: 'date', render: m => <span className="small">{fmtDate(String(m.created_at))} {fmtTime(String(m.created_at))}</span> },
          { key: 'full_name', label: 'Patient' }, { key: 'to_addr', label: 'To' },
          { key: 'kind', label: 'Type', type: 'enum' }, { key: 'channel', label: 'Channel', type: 'enum' },
          { key: 'body', label: 'Message', render: m => <span className="small muted">{String(m.body)}</span> },
          { key: 'status', label: 'Status', type: 'enum', render: m => <span className="badge info">{String(m.status).toLowerCase()}</span> },
        ]} />
      <div className="small muted">Messages are queued in the outbox. Connecting an SMS / WhatsApp Business / email provider (e.g. Gupshup, Twilio, MSG91) is required for actual delivery.</div>
    </div>
  )
}

function Feedback() {
  const { toast, can } = useApp()
  const [d, setD] = useState<Row | null>(null)
  const [add, setAdd] = useState<{ patient: Patient | null; score: number; comment: string } | null>(null)
  useEffect(() => { api.crm.feedback().then(setD) }, [])
  if (!d) return null
  const rows = d.rows as Row[]
  const nps = d.nps as number | null
  const pct = (k: string) => rows.length ? Math.round(Number(d[k]) * 100 / rows.length) : 0
  return (
    <div className="stack">
      <div className="grid g4">
        <Stat icon={<Smile size={20} />} label="Net Promoter Score" value={nps === null ? '—' : String(nps)} sub={nps === null ? 'no responses yet' : nps >= 50 ? 'Excellent' : nps >= 0 ? 'Good' : 'Needs attention'} tone={nps !== null && nps < 0 ? '#b91c1c' : '#15803d'} />
        <Stat icon={<MessageSquareHeart size={20} />} label="Responses" value={String(d.responses)} sub={`average ${d.average ?? '—'} / 10`} />
        <Stat icon={<Smile size={20} />} label="Promoters (9-10)" value={`${pct('promoters')}%`} sub={`${d.promoters} patients`} tone="#15803d" />
        <Stat icon={<Smile size={20} />} label="Detractors (0-6)" value={`${pct('detractors')}%`} sub={`${d.detractors} patients`} tone="#b91c1c" />
      </div>
      <div className="card card-pad">
        <div className="small bold muted" style={{ marginBottom: 6 }}>Score mix</div>
        <div style={{ display: 'flex', height: 14, borderRadius: 99, overflow: 'hidden', background: 'var(--border)' }}>
          <div style={{ width: pct('promoters') + '%', background: '#15803d' }} /><div style={{ width: pct('passives') + '%', background: '#eab308' }} /><div style={{ width: pct('detractors') + '%', background: '#dc2626' }} />
        </div>
      </div>
      <DataTable rows={rows} rowKey={r => String(r.id)} storageKey="crm-feedback" title="Feedback"
        actions={can('CRM', 'edit') && <>
          <button className="btn secondary sm" onClick={async () => { const r = await api.crm.requestFeedback(3); toast(`${r.queued} feedback requests queued`) }}><Send size={13} /> Request from recent patients</button>
          <button className="btn sm" onClick={() => setAdd({ patient: null, score: 9, comment: '' })}><Plus size={13} /> Record feedback</button></>}
        columns={[
          { key: 'created_at', label: 'Date', type: 'date' },
          { key: 'full_name', label: 'Patient', value: r => r.full_name ?? 'Anonymous' },
          { key: 'score', label: 'Score', type: 'number', render: r => { const s = Number(r.score); return <span className={'badge ' + (s >= 9 ? 'ok' : s >= 7 ? 'warn' : 'bad')}>{s} / 10</span> } },
          { key: 'group', label: 'Group', type: 'enum', value: r => Number(r.score) >= 9 ? 'Promoter' : Number(r.score) >= 7 ? 'Passive' : 'Detractor' },
          { key: 'comment', label: 'Comment' },
          { key: 'source', label: 'Source', type: 'enum' },
        ]} />
      {add && (
        <Modal title="Record feedback" onClose={() => setAdd(null)} footer={<><button className="btn secondary" onClick={() => setAdd(null)}>Cancel</button>
          <button className="btn" onClick={async () => { setD(await api.crm.addFeedback({ patientId: add.patient?.id, score: add.score, comment: add.comment })); setAdd(null); toast('Feedback saved') }}>Save</button></>}>
          <div className="stack">
            <PatientPicker value={add.patient} onChange={p => setAdd({ ...add, patient: p })} placeholder="Patient (optional)" />
            <div className="row" style={{ gap: 4 }}>{Array.from({ length: 11 }, (_, i) => (
              <button key={i} className={'btn sm ' + (add.score === i ? '' : 'secondary')} style={add.score === i ? { background: i >= 9 ? '#15803d' : i >= 7 ? '#ca8a04' : '#dc2626' } : undefined} onClick={() => setAdd({ ...add, score: i })}>{i}</button>))}</div>
            <textarea rows={3} placeholder="Comment" value={add.comment} onChange={e => setAdd({ ...add, comment: e.target.value })} />
          </div>
        </Modal>
      )}
    </div>
  )
}

export default function Crm() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'campaigns'
  return (
    <>
      <PageHead title="Patient CRM" sub="Campaigns, automatic reminders and patient feedback (NPS)" />
      <div className="tabs">{[['campaigns', 'Campaigns'], ['reminders', 'Reminders & outbox'], ['feedback', 'Feedback & NPS']].map(([k, l]) =>
        <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setParams({ tab: k })}>{k === 'campaigns' && <Megaphone size={14} />} {l}</button>)}</div>
      {tab === 'campaigns' && <Campaigns />}
      {tab === 'reminders' && <Reminders />}
      {tab === 'feedback' && <Feedback />}
    </>
  )
}
