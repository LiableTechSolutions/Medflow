import { useEffect, useState } from 'react'
import { api, QueueDef, Token } from '../api'

/** Full-screen display for waiting-room TVs. Public, auto-refreshing. */
export default function QueueBoard() {
  const [board, setBoard] = useState<{ queue: QueueDef; tokens: Token[] }[]>([])
  const [cfg, setCfg] = useState<Record<string, string>>({})
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    api.publicConfig().then(setCfg).catch(() => {})
    const load = () => api.publicBoard().then(setBoard).catch(() => {})
    load()
    const t = setInterval(() => { load(); setNow(new Date()) }, 3000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="board">
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div className="logo" style={{ width: 48, height: 48, fontSize: 22 }}>{(cfg['brand.name'] ?? 'M')[0]}</div>
        <div><div style={{ fontSize: 28, fontWeight: 800 }}>{cfg['brand.name'] ?? 'MedFlow'}</div><div style={{ opacity: .7 }}>Please wait for your token to be called</div></div>
        <div style={{ marginLeft: 'auto', fontSize: 40, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
      </div>
      <div className="board-grid">
        {board.map(b => {
          const cur = b.tokens.find(t => t.status === 'CALLED')
          const next = b.tokens.filter(t => t.status === 'WAITING').slice(0, 5)
          return (
            <div className="board-card" key={b.queue.id}>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{b.queue.name}</div>
              <div style={{ opacity: .6, marginTop: 14, fontSize: 14, letterSpacing: '.1em' }}>NOW SERVING</div>
              <div className="board-now">{cur?.tokenNo ?? '—'}</div>
              <div style={{ opacity: .6, fontSize: 14, letterSpacing: '.1em', marginBottom: 8 }}>NEXT</div>
              <div className="board-next">{next.length ? next.map(t => <span key={t.id}>{t.tokenNo}</span>) : <span style={{ opacity: .5 }}>—</span>}</div>
              <div style={{ marginTop: 18, opacity: .7 }}>{b.queue.waiting} waiting{b.queue.avgWaitMin !== null ? ` · approx. ${b.queue.avgWaitMin} min` : ''}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
