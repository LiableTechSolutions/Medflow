import { ReactNode, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  BarChart3, BedDouble, Bot, Building2, Database, HeartHandshake, Menu, ShieldCheck, UserCog, CalendarDays, ChevronsLeft, ClipboardList, FlaskConical, Globe, Languages, LayoutDashboard,
  FileBarChart, FileText, Gauge, History, KeyRound, LayoutGrid, LogOut, MessageCircle, Moon, Package, Pill, Receipt, Scissors, Search, Settings,
  ClipboardCheck, Contact, ShoppingCart, Stethoscope, Sun, Truck, Tv, Undo2, Users, Warehouse,
} from 'lucide-react'
import { api, Branch } from '../api'
import { CommandPalette } from './CommandPalette'
import { useApp } from './context'
import { initials } from './ui'
import { roleLabel } from '../pages/SettingsAdmin'
import { LanguagePicker } from './LanguagePicker'
import { LicenseBanner } from './license'
import { WhatsAppModal } from './whatsapp'
import { ChangePasswordModal } from './password'
import { NotificationBell } from './extras'
import { TwoStepModal } from './twostep'
import { InstallButton } from './pwa'

/**
 * `perm` = permission module; `module` = workspace module switch (defaults to perm); `edit` = needs edit access;
 * `needs` = only when that module is on (e.g. prescriptions need OPD); `hideIn` = hidden in that product edition.
 */
type Item = { to: string; label: string; icon: ReactNode; perm?: string; module?: string; adminOnly?: boolean; edit?: boolean; needs?: string; hideIn?: string }
const GROUPS: { title: string; items: Item[] }[] = [
  { title: 'nav.overview', items: [{ to: '/app', label: 'nav.dashboard', icon: <LayoutDashboard size={18} /> }] },
  {
    title: 'nav.frontOffice', items: [
      { to: '/app/appointments', label: 'nav.appointments', icon: <CalendarDays size={18} />, perm: 'APT' },
      { to: '/app/queue', label: 'nav.queue', icon: <ClipboardList size={18} />, perm: 'QUE' },
      { to: '/app/patients', label: 'nav.patients', icon: <Users size={18} />, perm: 'PAT' },
    ],
  },
  {
    title: 'nav.clinical', items: [
      { to: '/app/opd', label: 'nav.opd', icon: <Stethoscope size={18} />, perm: 'OPD' },
      { to: '/app/ipd', label: 'In-patients (IPD)', icon: <BedDouble size={18} />, perm: 'IPD' },
      { to: '/app/ot', label: 'ot.title', icon: <Scissors size={18} />, perm: 'OTM' },
      { to: '/app/lab', label: 'nav.lab', icon: <FlaskConical size={18} />, perm: 'LAB' },
    ],
  },
  {
    // Pharmacy section: each part of the pharmacy is its own menu item.
    title: 'nav.pharmacy', items: [
      { to: '/app/pharmacy?tab=overview', label: 'Pharmacy dashboard', icon: <Gauge size={18} />, perm: 'PHM' },
      { to: '/app/pharmacy?tab=pos', label: 'New sale (billing)', icon: <ShoppingCart size={18} />, perm: 'PHM', edit: true },
      { to: '/app/pharmacy?tab=rx', label: 'Prescriptions to dispense', icon: <FileText size={18} />, perm: 'PHM', edit: true, needs: 'OPD' },
      { to: '/app/pharmacy?tab=orders', label: 'Customer orders', icon: <Package size={18} />, perm: 'PHM' },
      { to: '/app/pharmacy?tab=inventory', label: 'Medicines & stock', icon: <Pill size={18} />, perm: 'PHM' },
      { to: '/app/pharmacy?tab=purchase', label: 'Purchases', icon: <Truck size={18} />, perm: 'PHM' },
      { to: '/app/pharmacy?tab=suppliers', label: 'Suppliers', icon: <Warehouse size={18} />, perm: 'PHM' },
      { to: '/app/pharmacy?tab=returns', label: 'Returns', icon: <Undo2 size={18} />, perm: 'PHM' },
      { to: '/app/pharmacy?tab=customers', label: 'Customers & credit', icon: <Contact size={18} />, perm: 'PHM' },
      { to: '/app/pharmacy?tab=count', label: 'Stock count', icon: <ClipboardCheck size={18} />, perm: 'PHM' },
      { to: '/app/pharmacy?tab=sales', label: 'Sales history', icon: <Receipt size={18} />, perm: 'PHM' },
      { to: '/app/pharmacy?tab=ledger', label: 'Stock ledger', icon: <History size={18} />, perm: 'PHM' },
      { to: '/app/pharmacy?tab=reports', label: 'Pharmacy reports', icon: <FileBarChart size={18} />, perm: 'PHM' },
    ],
  },
  {
    title: 'nav.revenue', items: [
      { to: '/app/billing', label: 'nav.billing', icon: <Receipt size={18} />, perm: 'BIL', hideIn: 'PHARMACY' },
      { to: '/app/insurance', label: 'Insurance & TPA', icon: <ShieldCheck size={18} />, perm: 'INS' },
      { to: '/app/reports', label: 'nav.reports', icon: <BarChart3 size={18} />, perm: 'RPT', hideIn: 'PHARMACY' },
    ],
  },
  {
    title: 'nav.growth', items: [
      { to: '/app/whatsapp', label: 'WhatsApp', icon: <MessageCircle size={18} />, perm: 'WAP' },
      { to: '/app/crm', label: 'Patient CRM', icon: <HeartHandshake size={18} />, perm: 'CRM' },
      { to: '/app/website', label: 'nav.website', icon: <Globe size={18} />, perm: 'CMS' },
      { to: '/app/ai', label: 'AI Services', icon: <Bot size={18} />, perm: 'AIX' },
    ],
  },
  {
    title: 'nav.administration', items: [
      { to: '/app/hr', label: 'HR & Roster', icon: <UserCog size={18} />, perm: 'HRM' },
      { to: '/app/data', label: 'Import & export', icon: <Database size={18} /> },
      { to: '/app/marketplace', label: 'nav.modules', icon: <LayoutGrid size={18} />, adminOnly: true },
      { to: '/app/settings', label: 'nav.settings', icon: <Settings size={18} />, perm: 'SET' },
    ],
  },
]

export default function Layout() {
  const { user, cfg, enabled, can, isAdmin, viewAs, setViewAs, logout, reload, t, locale, setLocale, toast } = useApp()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [palette, setPalette] = useState(false)
  const location = useLocation()
  useEffect(() => { setMobileOpen(false) }, [location.pathname, location.search])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true) } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])
  const [branches, setBranches] = useState<Branch[]>([])
  const [wa, setWa] = useState(false)
  const [pwOpen, setPwOpen] = useState(false)
  const [mfa, setMfa] = useState(false)
  const [menu, setMenu] = useState(false)
  useEffect(() => { api.branches().then(setBranches).catch(() => {}) }, [])
  const dark = cfg['theme.mode'] === 'dark'
  const toggleMode = async () => {
    if (!can('SET', 'edit')) { document.documentElement.dataset.mode = dark ? 'light' : 'dark'; return }
    await api.saveConfig({ 'theme.mode': dark ? 'light' : 'dark' }); reload()
  }
  const edition = cfg['tenant.edition']
  const pharmacyOnly = edition === 'PHARMACY'
  const visible = (i: Item) => {
    if (i.adminOnly) return isAdmin
    if (i.hideIn && i.hideIn === edition) return false
    if (i.needs && !enabled(i.needs)) return false
    if (!i.perm) return true
    const mod = i.module ?? i.perm
    return (mod === 'SET' || enabled(mod)) && can(i.perm, i.edit ? 'edit' : 'view')
  }
  // A screen opened by link / typed address that this role (or edition) can't use: say so instead of loading it.
  const screenItems = GROUPS.flatMap(g => g.items).filter(i => {
    const base = i.to.split('?')[0]
    return base !== '/app' && (location.pathname === base || location.pathname.startsWith(base + '/'))
  })
  const blocked = screenItems.length > 0 && !screenItems.some(i => visible({ ...i, edit: false }))
  // Pharmacy-only workspaces call patients "Customers".
  const label = (i: Item) => pharmacyOnly && i.to === '/app/patients' ? 'Customers' : t(i.label)
  // Menu items that open a tab of a page (…?tab=x) are highlighted only for that tab.
  const isActive = (i: Item, routerActive: boolean) => {
    const q = i.to.indexOf('?')
    if (q < 0) return routerActive
    const tab = new URLSearchParams(i.to.slice(q)).get('tab')
    return location.pathname === i.to.slice(0, q) && (new URLSearchParams(location.search).get('tab') ?? 'overview') === tab
  }

  return (
    <div className={'shell' + (collapsed ? ' collapsed' : '') + (mobileOpen ? ' mobile-open' : '')}>
      <div className="side-backdrop" onClick={() => setMobileOpen(false)} />
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <aside className="side">
        <div className="side-brand">
          {cfg['brand.logo'] ? <img src={cfg['brand.logo']} className="logo" alt="" /> : <div className="logo">{(cfg['brand.name'] ?? 'M')[0]}</div>}
          <div><div className="brand-name">{cfg['brand.name'] ?? 'MedFlow'}</div><div className="brand-sub">{cfg['brand.tagline']}</div></div>
        </div>
        <nav>
          {GROUPS.map(g => {
            const items = g.items.filter(visible)
            if (!items.length) return null
            return (
              <div key={g.title}>
                <div className="nav-group">{t(g.title)}</div>
                {items.map(i => (
                  <NavLink key={i.to} to={i.to} end={i.to === '/app'} className={({ isActive: a }) => 'nav-link' + (isActive(i, a) ? ' active' : '')} title={label(i)}>
                    {i.icon}<span className="nav-label">{label(i)}</span>
                  </NavLink>
                ))}
              </div>
            )
          })}
          {((enabled('QUE') && can('QUE')) || enabled('CMS')) && <div className="nav-group">{t('nav.displays')}</div>}
          {enabled('QUE') && can('QUE') && <a className="nav-link" href="/display/queue" target="_blank" rel="noreferrer" title={t('nav.tvBoard')}><Tv size={18} /><span className="nav-label">{t('nav.tvBoard')}</span></a>}
          {enabled('CMS') && <a className="nav-link" href="/site" target="_blank" rel="noreferrer" title={t('nav.clinicWebsite')}><Globe size={18} /><span className="nav-label">{t('nav.clinicWebsite')}</span></a>}
        </nav>
        <div className="side-foot">
          <button className="nav-link" style={{ background: 'none', border: 0, width: '100%', cursor: 'pointer', font: 'inherit' }} onClick={() => setCollapsed(c => !c)}>
            <ChevronsLeft size={18} style={{ transform: collapsed ? 'rotate(180deg)' : undefined }} /><span className="nav-label">{t('nav.collapse')}</span>
          </button>
        </div>
      </aside>
      <div style={{ minWidth: 0 }}>
        <header className="topbar">
          <button className="icon-btn mobile-menu-btn" onClick={() => setMobileOpen(true)} title="Menu"><Menu size={20} /></button>
          <button className="search-trigger" onClick={() => setPalette(true)}><Search size={16} /><span style={{ flex: 1 }}>{t('common.searchPatients').replace('(Ctrl+K)', '')}</span><span className="kbd hide-sm">Ctrl K</span></button>
          <div className="top-actions">
            <div className="row hide-sm hide-md" style={{ gap: 6 }}>
              <Building2 size={16} className="muted" />
              <select style={{ border: 0, background: 'transparent', fontWeight: 600, paddingLeft: 0 }}>
                {branches.map(b => <option key={b.id}>{b.name}{b.city ? ` · ${b.city}` : ''}</option>)}
              </select>
            </div>
            <LanguagePicker />
            <button className="icon-btn hide-sm hide-md" title="Toggle dark mode" onClick={toggleMode}>{dark ? <Sun size={18} /> : <Moon size={18} />}</button>
            <InstallButton />
            <NotificationBell />
            <div className="row" style={{ gap: 8, position: 'relative' }}>
              <button className="avatar" style={{ border: 0, cursor: 'pointer' }} title="Account" aria-label="Account menu" aria-expanded={menu} onClick={() => setMenu(m => !m)}>{initials(user?.fullName ?? '?')}</button>
              {menu && <>
                <div style={{ position: 'fixed', inset: 0, zIndex: 59 }} onClick={() => setMenu(false)} />
                <div className="card account-menu" role="menu" style={{ position: 'absolute', right: 0, top: 44, zIndex: 60, minWidth: 220, padding: 6, boxShadow: '0 10px 30px rgba(0,0,0,.15)' }}>
                  <div style={{ padding: '6px 10px 8px', borderBottom: '1px solid var(--border)', marginBottom: 4 }}><b>{user?.fullName}</b><div className="small muted">{user?.email}</div>
                    {(user?.roles?.length ?? 0) > 1 && <select className="role-switch" title="View as" aria-label="View as" value={viewAs} style={{ marginTop: 6, width: '100%' }}
                      onChange={e => { setViewAs(e.target.value); setMenu(false) }}>
                      {user!.roles.map(r => <option key={r} value={r}>View as {roleLabel(r)}</option>)}</select>}</div>
                  {[
                    { icon: <KeyRound size={16} />, label: 'Change password', run: () => setPwOpen(true) },
                    { icon: <ShieldCheck size={16} />, label: 'Two-step login', run: () => setMfa(true) },
                    { icon: dark ? <Sun size={16} /> : <Moon size={16} />, label: dark ? 'Light mode' : 'Dark mode', run: toggleMode },
                    { icon: <LogOut size={16} />, label: t('common.signOut'), run: logout },
                  ].map(x => <button key={x.label} role="menuitem" className="btn ghost" style={{ width: '100%', justifyContent: 'flex-start' }}
                    onClick={() => { setMenu(false); x.run() }}>{x.icon} {x.label}</button>)}
                </div></>}
              <div className="hide-sm hide-md" style={{ lineHeight: 1.2 }}><div className="bold">{user?.fullName}</div>
                {(user?.roles?.length ?? 0) > 1
                  ? <select className="role-switch" title="View as" value={viewAs} onChange={e => setViewAs(e.target.value)}>
                    {user!.roles.map(r => <option key={r} value={r}>View as {roleLabel(r)}</option>)}</select>
                  : <div className="small muted">{roleLabel(user?.role ?? '')}</div>}</div>
            </div>
            {enabled('WAP') && can('WAP', 'edit') && <button className="icon-btn" title="Send WhatsApp to any number" onClick={() => setWa(true)}><MessageCircle size={18} color="#25D366" /></button>}
            <button className="icon-btn hide-sm hide-md" title="Change password" onClick={() => setPwOpen(true)}><KeyRound size={18} /></button>
            <button className="icon-btn hide-sm hide-md" title="Two-step login" onClick={() => setMfa(true)}><ShieldCheck size={18} /></button>
            <button className="icon-btn hide-sm hide-md" title={t('common.signOut')} onClick={logout}><LogOut size={18} /></button>
          </div>
        </header>
        <LicenseBanner />
        <main className="content">{blocked
          ? <div className="card card-pad" style={{ maxWidth: 520, margin: '40px auto', textAlign: 'center' }}>
            <ShieldCheck size={28} className="muted" /><h3 style={{ margin: '8px 0 4px' }}>No access to this screen</h3>
            <div className="muted">Your role can't open this part of MedFlow. Ask your administrator if you need it.</div>
            <NavLink to="/app" className="btn secondary" style={{ marginTop: 14 }}>Go to dashboard</NavLink></div>
          : <Outlet />}</main>
        {mfa && <TwoStepModal onClose={() => setMfa(false)} />}
        {wa && <WhatsAppModal onClose={() => setWa(false)} />}
        {pwOpen && <ChangePasswordModal onClose={() => setPwOpen(false)} onChanged={() => { setPwOpen(false); toast('Password changed') }} />}
      </div>
    </div>
  )
}
