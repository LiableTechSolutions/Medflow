import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight, BarChart3, BedDouble, Bot, HeartHandshake, ShieldCheck, UserCog, CalendarDays, ClipboardList, Database, FileText, FlaskConical, Globe, Home, Package, Pill, Receipt,
  Scissors, Search, Settings, ShoppingCart, Stethoscope, Truck, User, UserPlus, Users,
} from 'lucide-react'
import { api, SearchHit } from '../api'
import { useApp } from './context'

type Cmd = { label: string; hint?: string; to: string; icon: ReactNode; perm?: string; edit?: boolean; adminOnly?: boolean; keywords?: string }

/** Every screen and common action, so users can find a feature even when they don't know where it lives. */
const COMMANDS: Cmd[] = [
  { label: 'Dashboard', to: '/app', icon: <Home size={16} />, keywords: 'home overview' },
  { label: 'Register new patient', to: '/app/patients?new=1', icon: <UserPlus size={16} />, perm: 'PAT', edit: true, keywords: 'add patient registration' },
  { label: 'Patients', to: '/app/patients', icon: <Users size={16} />, perm: 'PAT' },
  { label: 'Book appointment', to: '/app/appointments?new=1', icon: <CalendarDays size={16} />, perm: 'APT', edit: true, keywords: 'schedule booking' },
  { label: 'Appointments calendar', to: '/app/appointments', icon: <CalendarDays size={16} />, perm: 'APT' },
  { label: 'Queue / tokens', to: '/app/queue', icon: <ClipboardList size={16} />, perm: 'QUE', keywords: 'token waiting call next' },
  { label: 'OPD worklist', to: '/app/opd', icon: <Stethoscope size={16} />, perm: 'OPD', keywords: 'consultation emr prescription' },
  { label: 'New invoice', to: '/app/billing?patient=', icon: <Receipt size={16} />, perm: 'BIL', edit: true, keywords: 'bill payment receipt' },
  { label: 'Billing & invoices', to: '/app/billing', icon: <Receipt size={16} />, perm: 'BIL' },
  { label: 'Pharmacy — new sale (POS)', to: '/app/pharmacy?tab=pos', icon: <ShoppingCart size={16} />, perm: 'PHM', edit: true, keywords: 'counter sell dispense' },
  { label: 'Pharmacy — customer orders', to: '/app/pharmacy?tab=orders', icon: <Package size={16} />, perm: 'PHM', keywords: 'delivery whatsapp phone order' },
  { label: 'Pharmacy — prescriptions to dispense', to: '/app/pharmacy?tab=rx', icon: <FileText size={16} />, perm: 'PHM' },
  { label: 'Pharmacy — inventory', to: '/app/pharmacy?tab=inventory', icon: <Pill size={16} />, perm: 'PHM', keywords: 'stock medicines batch expiry' },
  { label: 'Pharmacy — purchase orders', to: '/app/pharmacy?tab=purchase', icon: <Truck size={16} />, perm: 'PHM', keywords: 'po grn receive supplier' },
  { label: 'Pharmacy — suppliers', to: '/app/pharmacy?tab=suppliers', icon: <Truck size={16} />, perm: 'PHM', keywords: 'vendor distributor' },
  { label: 'Pharmacy — sales history', to: '/app/pharmacy?tab=sales', icon: <Receipt size={16} />, perm: 'PHM' },
  { label: 'Pharmacy — reports', to: '/app/pharmacy?tab=reports', icon: <FileText size={16} />, perm: 'PHM', keywords: 'gst sales expiry stock download excel' },
  { label: 'WhatsApp — send a message', to: '/app/whatsapp?tab=send', icon: <FileText size={16} />, perm: 'WAP', edit: true, keywords: 'whatsapp message sms send bulk reminder' },
  { label: 'Pharmacy — stock ledger', to: '/app/pharmacy?tab=ledger', icon: <FileText size={16} />, perm: 'PHM', keywords: 'movement audit' },
  { label: 'Lab — worklist', to: '/app/lab?tab=worklist', icon: <FlaskConical size={16} />, perm: 'LAB', keywords: 'samples results' },
  { label: 'Lab — home collection bookings', to: '/app/lab?tab=bookings', icon: <Package size={16} />, perm: 'LAB', keywords: 'phlebotomist order home visit' },
  { label: 'Lab — test packages', to: '/app/lab?tab=packages', icon: <Package size={16} />, perm: 'LAB', keywords: 'profile health check' },
  { label: 'Lab — test catalog', to: '/app/lab?tab=catalog', icon: <FlaskConical size={16} />, perm: 'LAB', keywords: 'reference range price' },
  { label: 'IPD — bed board', to: '/app/ipd', icon: <BedDouble size={16} />, perm: 'IPD', keywords: 'admission ward bed inpatient discharge' },
  { label: 'IPD — admissions', to: '/app/ipd?tab=admissions', icon: <BedDouble size={16} />, perm: 'IPD' },
  { label: 'Operation theatre — OT board', to: '/app/ot', icon: <Scissors size={16} />, perm: 'OTM', keywords: 'surgery ot theatre operation surgical list' },
  { label: 'Schedule surgery', to: '/app/ot?new=1', icon: <Scissors size={16} />, perm: 'OTM', edit: true, keywords: 'book ot operation' },
  { label: 'OT procedures & rates', to: '/app/ot?tab=procedures', icon: <Scissors size={16} />, perm: 'OTM', keywords: 'surgery package price' },
  { label: 'Insurance claims & pre-auth', to: '/app/insurance', icon: <ShieldCheck size={16} />, perm: 'INS', keywords: 'tpa cashless policy settlement' },
  { label: 'CRM campaigns', to: '/app/crm', icon: <HeartHandshake size={16} />, perm: 'CRM', keywords: 'sms whatsapp marketing' },
  { label: 'CRM reminders & outbox', to: '/app/crm?tab=reminders', icon: <HeartHandshake size={16} />, perm: 'CRM' },
  { label: 'Patient feedback & NPS', to: '/app/crm?tab=feedback', icon: <HeartHandshake size={16} />, perm: 'CRM', keywords: 'review rating survey' },
  { label: 'HR — staff & roster', to: '/app/hr', icon: <UserCog size={16} />, perm: 'HRM', keywords: 'employee shift duty' },
  { label: 'HR — attendance', to: '/app/hr?tab=attendance', icon: <UserCog size={16} />, perm: 'HRM' },
  { label: 'HR — leave requests', to: '/app/hr?tab=leave', icon: <UserCog size={16} />, perm: 'HRM' },
  { label: 'Doctor payouts', to: '/app/hr?tab=payouts', icon: <UserCog size={16} />, perm: 'HRM', keywords: 'revenue share commission' },
  { label: 'AI — demand forecast', to: '/app/ai', icon: <Bot size={16} />, perm: 'AIX', keywords: 'prediction stock' },
  { label: 'AI — no-show risk', to: '/app/ai?tab=noshow', icon: <Bot size={16} />, perm: 'AIX' },
  { label: 'AI drafting', to: '/app/ai?tab=drafting', icon: <Bot size={16} />, perm: 'AIX', keywords: 'summary claude write' },
  { label: 'Reports', to: '/app/reports', icon: <BarChart3 size={16} />, perm: 'RPT', keywords: 'analytics mis collections' },
  { label: 'Website & landing pages', to: '/app/website', icon: <Globe size={16} />, perm: 'CMS' },
  { label: 'Import & export data', to: '/app/data', icon: <Database size={16} />, keywords: 'excel csv migrate upload download' },
  { label: 'Settings', to: '/app/settings', icon: <Settings size={16} />, perm: 'SET', keywords: 'branding users roles print language' },
]

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate()
  const { can, enabled, isAdmin } = useApp()
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[]>([])
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) { setQ(''); setHits([]); setActive(0); setTimeout(() => input.current?.focus(), 30) } }, [open])
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return }
    const t = setTimeout(() => api.search(q).then(setHits).catch(() => setHits([])), 180)
    return () => clearTimeout(t)
  }, [q])

  const commands = useMemo(() => {
    const term = q.trim().toLowerCase()
    return COMMANDS.filter(c => (!c.perm || ((c.perm === 'SET' || enabled(c.perm)) && can(c.perm, c.edit ? 'edit' : 'view'))) && (!c.adminOnly || isAdmin))
      .filter(c => !term || (c.label + ' ' + (c.keywords ?? '')).toLowerCase().split(/\s+/).some(w => w.startsWith(term)) || c.label.toLowerCase().includes(term))
      .slice(0, term ? 8 : 10)
  }, [q, can, enabled, isAdmin])

  const items: { key: string; label: string; sub?: string; icon: ReactNode; to: string; group: string }[] = [
    ...hits.map((h, i) => ({ key: 'h' + i, label: h.title, sub: `${h.type} · ${h.subtitle ?? ''}`, icon: <User size={16} />, to: h.link, group: 'Records' })),
    ...commands.map(c => ({ key: c.to + c.label, label: c.label, sub: c.hint, icon: c.icon, to: c.to, group: q ? 'Screens & actions' : 'Jump to' })),
  ]
  useEffect(() => { setActive(0) }, [hits.length, commands.length])
  const go = (to: string) => { onClose(); nav(to) }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(items.length - 1, a + 1)) }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
    if (e.key === 'Enter' && items[active]) go(items[active].to)
    if (e.key === 'Escape') onClose()
  }
  if (!open) return null
  let lastGroup = ''
  return (
    <div className="overlay" style={{ paddingTop: '10vh' }} onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="cmdk" onKeyDown={onKey}>
        <div className="cmdk-input"><Search size={18} className="muted" />
          <input ref={input} value={q} onChange={e => setQ(e.target.value)} placeholder="Search patients, invoices, orders, medicines, tests — or type a screen name" />
          <span className="kbd">Esc</span></div>
        <div className="cmdk-list">
          {items.map((it, i) => {
            const header = it.group !== lastGroup ? <div className="cmdk-group">{it.group}</div> : null
            lastGroup = it.group
            return (
              <div key={it.key}>
                {header}
                <div className={'cmdk-item' + (i === active ? ' active' : '')} onMouseEnter={() => setActive(i)} onClick={() => go(it.to)}>
                  <span className="ico">{it.icon}</span>
                  <div style={{ flex: 1, minWidth: 0 }}><div className="bold">{it.label}</div>{it.sub && <div className="small muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.sub}</div>}</div>
                  {i === active && <ArrowRight size={16} className="muted" />}
                </div>
              </div>
            )
          })}
          {items.length === 0 && <div className="empty">{q.trim().length < 2 ? 'Type at least 2 characters' : `Nothing matches “${q}” in the modules you can access.`}</div>}
        </div>
        <div className="row small muted" style={{ padding: '8px 16px', borderTop: '1px solid var(--border)', gap: 14 }}>
          <span><span className="kbd">↑</span> <span className="kbd">↓</span> move</span><span><span className="kbd">Enter</span> open</span><span><span className="kbd">Ctrl</span> + <span className="kbd">K</span> anywhere</span>
        </div>
      </div>
    </div>
  )
}
