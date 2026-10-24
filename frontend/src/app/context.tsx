import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react'
import { api, ApiError, getToken, Module, Perms, setToken, User } from '../api'
import { ForcedPasswordChange } from './password'
import { setLabels, startTranslating, stopTranslating } from './labels'

export type Cfg = Record<string, string>

export function applyTheme(c: Cfg) {
  const r = document.documentElement
  if (c['theme.primary']) r.style.setProperty('--primary', c['theme.primary'])
  if (c['theme.accent']) r.style.setProperty('--accent', c['theme.accent'])
  if (c['theme.radius']) r.style.setProperty('--radius', c['theme.radius'] + 'px')
  if (c['theme.font']) r.style.setProperty('--font', `'${c['theme.font']}', system-ui, sans-serif`)
  r.dataset.mode = c['theme.mode'] === 'dark' ? 'dark' : 'light'
  r.dataset.sidebar = c['theme.sidebar'] === 'light' ? 'light' : 'dark'
  if (c['brand.name']) document.title = c['brand.name']
}

const LOCALE_KEY = 'medflow.locale'
const VIEW_AS_KEY = 'medflow.viewAs'
function savedLocale(): string | null {
  try { return localStorage.getItem(LOCALE_KEY) } catch { return null }
}

type AppState = {
  user: User | null
  cfg: Cfg
  modules: Module[]
  enabled: (code: string) => boolean
  can: (module: string, level?: 'view' | 'edit') => boolean
  isAdmin: boolean
  /** Which of the user's roles drives the dashboard (users with several roles can switch). */
  viewAs: string
  setViewAs: (role: string) => void
  reload: () => Promise<void>
  /** Signs in; when two-step login is on, returns { mfaToken } and the code is sent with loginMfa. */
  login: (email: string, password: string) => Promise<User | { mfaToken: string }>
  loginMfa: (mfaToken: string, code: string) => Promise<User>
  logout: () => void
  adoptSession: (token: string, u: User) => Promise<void>
  toast: (msg: string, error?: boolean) => void
  locale: string
  setLocale: (l: string) => void
  t: (key: string, fallback?: string) => string
  reloadMessages: () => Promise<void>
}

const Ctx = createContext<AppState>(null as unknown as AppState)
export const useApp = () => useContext(Ctx)
/** Shorthand for components that only need translations. */
export const useT = () => useContext(Ctx).t

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  const [cfg, setCfg] = useState<Cfg>({})
  const [modules, setModules] = useState<Module[]>([])
  const [perms, setPerms] = useState<Perms>({})
  const [locale, setLocaleState] = useState(savedLocale() ?? 'en')
  const [viewAsPick, setViewAsPick] = useState<string | null>(() => { try { return localStorage.getItem(VIEW_AS_KEY) } catch { return null } })
  const [messages, setMessages] = useState<Record<string, string>>({})
  const [toasts, setToasts] = useState<{ id: number; msg: string; error?: boolean }[]>([])
  // Set after an administrator reset this user's password: they must choose a new one first.
  const [mustChange, setMustChange] = useState(false)

  const toast = useCallback((msg: string, error?: boolean) => {
    const id = Date.now() + Math.random()
    setToasts(t => [...t, { id, msg, error }])
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 3200)
  }, [])

  const reloadMessages = useCallback(async () => {
    let m: Record<string, string> = {}
    try { m = await api.i18n(locale) } catch { /* keep English */ }
    setMessages(m)
    // Apply the label service to every screen when a language other than English is active.
    stopTranslating()
    if (locale !== 'en') { setLabels(m); startTranslating() }
  }, [locale])
  useEffect(() => { reloadMessages(); document.documentElement.lang = locale }, [reloadMessages, locale])

  const reload = useCallback(async () => {
    const [c, m, p] = await Promise.all([api.config(), api.modules(), api.permissions()])
    setCfg(c); setModules(m); setPerms(p); applyTheme(c)
    if (!savedLocale() && c['i18n.default']) setLocaleState(c['i18n.default'])
  }, [])

  useEffect(() => {
    api.publicConfig().then(applyTheme).catch(() => {})
    const onLogout = () => setUser(null)
    const onPassword = () => setMustChange(true)
    window.addEventListener('medflow:logout', onLogout)
    window.addEventListener('medflow:password', onPassword)
    if (getToken()) {
      api.me().then(async u => {
        setUser(u)
        try { await reload() } catch (e) { if ((e as ApiError).status === 428) setMustChange(true); else throw e }
      }).catch(() => setToken(null)).finally(() => setReady(true))
    } else setReady(true)
    return () => { window.removeEventListener('medflow:logout', onLogout); window.removeEventListener('medflow:password', onPassword) }
  }, [reload])

  const start = async (r: { token: string; user: User; mustChangePassword?: boolean }) => {
    setToken(r.token)
    setUser(r.user)
    if (r.mustChangePassword) { setMustChange(true); return r.user }
    await reload()
    return r.user
  }
  const login = async (email: string, password: string): Promise<User | { mfaToken: string }> => {
    const r = await api.login(email, password)
    if (r.mfaRequired && r.mfaToken) return { mfaToken: r.mfaToken }
    return start(r as { token: string; user: User; mustChangePassword?: boolean })
  }
  const loginMfa = async (mfaToken: string, code: string) => start(await api.loginMfa(mfaToken, code))
  const passwordChanged = async () => { setMustChange(false); await reload() }
  /** Start a session from a token issued elsewhere (e.g. self-service signup). */
  const adoptSession = async (token: string, u: User) => { setToken(token); setUser(u); await reload() }
  const logout = () => { api.logout().catch(() => {}); setToken(null); setUser(null); setMustChange(false) }
  const enabled = (code: string) => modules.some(m => m.code === code && m.enabled && m.licensed !== false)
  const isAdmin = !!user?.roles?.includes('ADMIN')
  const viewAs = user && viewAsPick && user.roles?.includes(viewAsPick) ? viewAsPick : user?.role ?? ''
  const setViewAs = (r: string) => { try { localStorage.setItem(VIEW_AS_KEY, r) } catch { /* ignore */ } setViewAsPick(r) }
  const can = (module: string, level: 'view' | 'edit' = 'view') => {
    if (isAdmin) return true
    const p = perms[module]
    return !!p && (level === 'view' ? p.view : p.edit)
  }
  // Switching language reloads so every screen is drawn fresh in the new language.
  const setLocale = (l: string) => { try { localStorage.setItem(LOCALE_KEY, l) } catch { /* ignore */ } if (l !== locale) window.location.reload() }
  const t = (key: string, fallback?: string) => messages[key] ?? fallback ?? key

  if (!ready) return null
  return (
    <Ctx.Provider value={{ user, cfg, modules, enabled, can, isAdmin, viewAs, setViewAs, reload, login, loginMfa, logout, adoptSession, toast, locale, setLocale, t, reloadMessages }}>
      {user && mustChange ? <ForcedPasswordChange onDone={passwordChanged} onSignOut={logout} /> : children}
      <div className="toast-wrap">
        {toasts.map(x => <div key={x.id} className={'toast' + (x.error ? ' error' : '')}>{x.msg}</div>)}
      </div>
    </Ctx.Provider>
  )
}
