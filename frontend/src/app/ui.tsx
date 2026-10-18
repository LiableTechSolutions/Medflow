import { ReactNode, useEffect, useRef, useState } from 'react'
import { Inbox, Search, X } from 'lucide-react'
import { api, Patient } from '../api'

export const today = () => new Date().toLocaleDateString('en-CA')

export function money(n: number | undefined | null, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(n ?? 0))
}

export function age(dob?: string) {
  if (!dob) return ''
  const d = new Date(dob)
  const n = new Date()
  let y = n.getFullYear() - d.getFullYear()
  if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) y--
  return y + 'y'
}

export function initials(name: string) {
  return name.replace(/^Dr\.?\s*/i, '').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase()
}

export function fmtTime(iso?: string) {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/** Date/time locale for the active language (Indian formats), e.g. hi-IN or en-IN. */
export const dateLocale = () => (document.documentElement.lang || 'en') + '-IN'

export function fmtDate(iso?: string) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
}

const TONES: Record<string, string> = {
  BOOKED: 'info', CHECKED_IN: 'warn', IN_CONSULT: 'primary', COMPLETED: 'ok', CANCELLED: 'bad', NO_SHOW: 'bad',
  WAITING: 'warn', CALLED: 'primary', DONE: 'ok', SKIPPED: 'bad',
  PAID: 'ok', PARTIAL: 'warn', UNPAID: 'bad',
  ORDERED: 'info', COLLECTED: 'warn', RESULTED: 'primary', VERIFIED: 'ok',
  DRAFT: '', PUBLISHED: 'ok', SIGNED: 'ok',
  HIGH: 'bad', LOW: 'warn', NORMAL: 'ok', ONLINE: 'primary', DESK: '',
}

export function Status({ s }: { s?: string }) {
  if (!s) return null
  return <span className={'badge ' + (TONES[s] ?? '')}>{s.replace('_', ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase())}</span>
}

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {children && <div className="row">{children}</div>}
    </div>
  )
}

export function Stat({ icon, label, value, sub, tone }: { icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  const style = tone ? { background: `color-mix(in srgb, ${tone} 14%, transparent)`, color: tone } : undefined
  return (
    <div className="card stat">
      <div className="stat-icon" style={style}>{icon}</div>
      <div><div className="stat-label">{label}</div><div className="stat-value">{value}</div>{sub && <div className="stat-sub">{sub}</div>}</div>
    </div>
  )
}

export function Empty({ text, children }: { text: string; children?: ReactNode }) {
  return <div className="empty"><Inbox size={32} /><div>{text}</div>{children && <div style={{ marginTop: 12 }}>{children}</div>}</div>
}

export function Modal({ title, onClose, children, footer, wide }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')}>
        <div className="modal-head"><h3>{title}</h3><div className="spacer" /><button className="icon-btn" onClick={onClose}><X size={18} /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

export function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="switch"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /><span /></label>
}

/** Type-ahead patient search used across modules. */
export function PatientPicker({ value, onChange, placeholder = 'Search patient by name, UHID or phone' }: {
  value: Patient | null; onChange: (p: Patient | null) => void; placeholder?: string
}) {
  const [q, setQ] = useState('')
  const [list, setList] = useState<Patient[]>([])
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => api.patients(q).then(setList).catch(() => {}), 150)
    return () => clearTimeout(t)
  }, [q, open])
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])
  if (value) {
    return (
      <div className="row card" style={{ padding: '8px 12px' }}>
        <div className="avatar">{initials(value.fullName)}</div>
        <div><div className="bold">{value.fullName}</div><div className="small muted">{value.uhid} · {value.gender} {age(value.dob)} · {value.phone}</div></div>
        <div className="spacer" />
        <button className="icon-btn" onClick={() => onChange(null)}><X size={16} /></button>
      </div>
    )
  }
  return (
    <div className="search" style={{ maxWidth: 'none' }} ref={ref}>
      <Search size={16} />
      <input value={q} placeholder={placeholder} onFocus={() => setOpen(true)} onChange={e => { setQ(e.target.value); setOpen(true) }} />
      {open && list.length > 0 && (
        <div className="search-results" style={{ zIndex: 60 }}>
          {list.slice(0, 8).map(p => (
            <button key={p.id} onClick={() => { onChange(p); setOpen(false); setQ('') }}>
              <div className="avatar">{initials(p.fullName)}</div>
              <div><div className="bold">{p.fullName}</div><div className="small muted">{p.uhid} · {p.phone}</div></div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
