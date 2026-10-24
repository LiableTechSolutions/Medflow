import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { Building2, Gauge, Globe, Inbox, KeyRound, LogOut, Palette, Tag, Tags, UploadCloud, UserPlus } from 'lucide-react'
import { api } from '../../api'
import { useApp } from '../../app/context'
import { initials } from '../../app/ui'

const NAV = [
  { to: '/platform', label: 'Overview', icon: <Gauge size={18} />, end: true },
  { to: '/platform/customers', label: 'Customers', icon: <Building2 size={18} /> },
  { to: '/platform/leads', label: 'Sales leads', icon: <Inbox size={18} /> },
  { to: '/platform/coupons', label: 'Coupons', icon: <Tag size={18} /> },
  { to: '/platform/licenses', label: 'Licenses (installed)', icon: <KeyRound size={18} /> },
  { to: '/platform/releases', label: 'App releases', icon: <UploadCloud size={18} /> },
  { to: '/platform/plans', label: 'Plans & editions', icon: <Tags size={18} /> },
  { to: '/platform/branding', label: 'Branding & themes', icon: <Palette size={18} /> },
]

const BrandCtx = createContext<{ brand: Record<string, string>; reloadBrand: () => void }>({ brand: {}, reloadBrand: () => {} })
export const usePlatformBrand = () => useContext(BrandCtx)

export default function PlatformLayout() {
  const { user, logout } = useApp()
  const [brand, setBrand] = useState<Record<string, string>>({})
  const reloadBrand = useCallback(() => { api.branding().then(setBrand).catch(() => {}) }, [])
  useEffect(() => { reloadBrand() }, [reloadBrand])
  useEffect(() => {
    const r = document.documentElement
    r.dataset.mode = 'light'
    r.style.setProperty('--primary', brand['platform.primary'] ?? '#4f46e5')
    r.style.setProperty('--accent', brand['platform.accent'] ?? '#06b6d4')
    document.title = `${brand['platform.name'] ?? 'MedFlow'} Control Center`
  }, [brand])
  const name = brand['platform.name'] ?? 'MedFlow'
  return (
    <BrandCtx.Provider value={{ brand, reloadBrand }}>
      <div className="shell" style={{ ['--side-bg' as string]: brand['platform.sidebar'] ?? '#0a0f1e', ['--side-text' as string]: '#d6dcf0', ['--side-muted' as string]: '#7c86a6' }}>
        <aside className="side">
          <div className="side-brand">
            <div className="logo" style={{ background: `linear-gradient(135deg, var(--primary), var(--accent))` }}>{name[0]}</div>
            <div><div className="brand-name">{name}</div><div className="brand-sub">Control Center</div></div>
          </div>
          <nav>
            <div className="nav-group">Platform</div>
            {NAV.map(n => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => 'nav-link' + (isActive ? ' active' : '')}>
                {n.icon}<span className="nav-label">{n.label}</span>
              </NavLink>
            ))}
            <div className="nav-group">Shortcuts</div>
            <a className="nav-link" href="/" target="_blank" rel="noreferrer"><Globe size={18} /><span className="nav-label">Product website</span></a>
            <a className="nav-link" href="/signup" target="_blank" rel="noreferrer"><UserPlus size={18} /><span className="nav-label">Signup page</span></a>
          </nav>
          <div className="side-foot">
            <div className="row" style={{ gap: 10, padding: '4px 6px' }}>
              <div className="avatar" style={{ background: 'rgba(255,255,255,.1)', color: '#fff' }}>{initials(user?.fullName ?? '?')}</div>
              <div style={{ lineHeight: 1.2, flex: 1, minWidth: 0 }}><div className="bold" style={{ color: '#fff' }}>{user?.fullName}</div><div className="small" style={{ color: 'var(--side-muted)' }}>Super admin</div></div>
              <button className="icon-btn" title="Sign out" onClick={logout} style={{ color: 'var(--side-muted)' }}><LogOut size={18} /></button>
            </div>
          </div>
        </aside>
        <div style={{ minWidth: 0 }}>
          <main className="content"><Outlet /></main>
        </div>
      </div>
    </BrandCtx.Provider>
  )
}
