import { useEffect, useState } from 'react'
import { Megaphone, Plus, SkipForward, Ticket, Timer, Tv, Users } from 'lucide-react'
import { api, QueueDef, Token } from '../api'
import { useApp, useT } from '../app/context'
import { Empty, fmtTime, PageHead, Stat, Status } from '../app/ui'
import { print } from '../app/printDocs'

const PRIORITY = ['Normal', 'Senior / follow-up', 'Emergency']

export default function Queue() {
  const { toast, cfg } = useApp()
  const [printSlip, setPrintSlip] = useState(false)
  const [queues, setQueues] = useState<QueueDef[]>([])
  const [sel, setSel] = useState<number | null>(null)
  const [tokens, setTokens] = useState<Token[]>([])
  const [name, setName] = useState('')
  const [prio, setPrio] = useState(0)

  const loadQueues = () => api.queues().then(q => { setQueues(q); setSel(s => s ?? q[0]?.id ?? null) })
  const loadTokens = (id = sel) => id !== null && api.tokens(id).then(setTokens)
  useEffect(() => { loadQueues() }, [])
  useEffect(() => {
    loadTokens()
    const t = setInterval(() => { loadTokens(); loadQueues() }, 4000)
    return () => clearInterval(t)
  }, [sel])

  const issue = async () => {
    if (sel === null) return
    const t = await api.issue(sel, name, prio)
    toast(`Token ${t.tokenNo} issued`)
    if (printSlip) print.token(cfg, t, queues.find(x => x.id === sel)?.name ?? '')
    setName(''); setPrio(0); loadTokens(); loadQueues()
  }
  const next = async () => {
    if (sel === null) return
    const list = await api.callNext(sel)
    setTokens(list); loadQueues()
    const now = list.find(t => t.status === 'CALLED')
    if (now) {
      toast(`Calling ${now.tokenNo}`)
      try { speechSynthesis.speak(new SpeechSynthesisUtterance(`Token ${now.tokenNo.replace('-', ' ')}, please proceed`)) } catch { /* no speech */ }
    } else toast('Queue is empty')
  }
  const skip = async (t: Token) => { await api.tokenStatus(t.id, 'SKIPPED'); loadTokens(); loadQueues() }

  const q = queues.find(x => x.id === sel)
  const current = tokens.find(t => t.status === 'CALLED')
  const waiting = tokens.filter(t => t.status === 'WAITING')
  const totalWaiting = queues.reduce((s, x) => s + x.waiting, 0)

  return (
    <>
      <PageHead title={useT()('page.queue')} sub="Live token queues — patients see their turn on the TV board and phone">
        <a className="btn secondary" href="/display/queue" target="_blank" rel="noreferrer"><Tv size={16} /> Open TV board</a>
      </PageHead>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        {queues.map(x => (
          <button key={x.id} className="card stat" onClick={() => setSel(x.id)}
            style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit', outline: sel === x.id ? '2px solid var(--primary)' : 'none' }}>
            <div className="stat-icon"><Users size={20} /></div>
            <div><div className="stat-label">{x.name}</div><div className="stat-value">{x.waiting}</div><div className="stat-sub">waiting · {x.servedToday} served{x.avgWaitMin !== null ? ` · ~${x.avgWaitMin} min wait` : ''}</div></div>
          </button>
        ))}
        <Stat icon={<Timer size={20} />} label="All counters" value={totalWaiting} sub="patients waiting" tone="#b45309" />
      </div>

      <div className="split">
        <div className="card">
          <div className="card-head"><h3>{q?.name} — waiting list</h3><span className="badge">{waiting.length} waiting</span></div>
          {tokens.length ? tokens.map(t => (
            <div key={t.id} className="token-row" style={t.status === 'CALLED' ? { background: 'var(--primary-soft)' } : undefined}>
              <div className="token-no">{t.tokenNo}</div>
              <div style={{ flex: 1 }}><b>{t.patientName}</b><div className="small muted">Issued {fmtTime(t.issuedAt)}</div></div>
              {t.priority > 0 && <span className={'badge ' + (t.priority === 2 ? 'bad' : 'warn')}>{PRIORITY[t.priority]}</span>}
              <Status s={t.status} />
              {t.status === 'WAITING' && <button className="icon-btn" title="Skip" onClick={() => skip(t)}><SkipForward size={16} /></button>}
            </div>
          )) : <Empty text="No one is waiting in this queue." />}
        </div>
        <div className="stack">
          <div className="card card-pad" style={{ textAlign: 'center' }}>
            <div className="muted small bold">NOW SERVING</div>
            <div className="token-big" style={{ margin: '6px 0' }}>{current?.tokenNo ?? '—'}</div>
            <div className="muted">{current?.patientName ?? 'No active token'}</div>
            <button className="btn lg accent" style={{ marginTop: 16, width: '100%', justifyContent: 'center' }} onClick={next}><Megaphone size={18} /> Call next</button>
            <div className="small muted" style={{ marginTop: 8 }}>Next: {waiting[0]?.tokenNo ?? 'none'}</div>
          </div>
          <div className="card">
            <div className="card-head"><h3><Ticket size={16} style={{ verticalAlign: -3 }} /> Issue walk-in token</h3></div>
            <div className="card-pad stack" style={{ gap: 12 }}>
              <label className="field">Patient name<input placeholder="Optional" value={name} onChange={e => setName(e.target.value)} /></label>
              <label className="field">Priority<select value={prio} onChange={e => setPrio(Number(e.target.value))}>{PRIORITY.map((p, i) => <option key={p} value={i}>{p}</option>)}</select></label>
              <label className="row small"><input type="checkbox" checked={printSlip} onChange={e => setPrintSlip(e.target.checked)} /> Print token slip</label>
              <button className="btn" onClick={issue}><Plus size={16} /> Issue token</button>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
