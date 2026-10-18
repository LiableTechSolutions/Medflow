import { Theme } from '../api'

/** Small picture of a theme (sidebar, background, buttons). */
export function ThemeSwatch({ t, small }: { t: Pick<Theme, 'primaryColor' | 'accentColor' | 'sidebar' | 'mode' | 'radius' | 'font'>; small?: boolean }) {
  const h = small ? 48 : 96
  return (
    <div style={{ display: 'flex', height: h, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)', fontFamily: t.font }}>
      <div style={{ width: small ? 28 : 54, background: t.sidebar === 'dark' ? '#0b1f1d' : '#fff', padding: 6, borderRight: '1px solid var(--border)' }}>
        {!small && [0, 1, 2].map(i => <div key={i} style={{ height: 8, borderRadius: 4, marginBottom: 6, background: i === 0 ? t.primaryColor : t.sidebar === 'dark' ? '#2a3d3b' : '#e3e8ee' }} />)}
      </div>
      <div style={{ flex: 1, background: t.mode === 'dark' ? '#121c1b' : '#f4f6f8', padding: small ? 8 : 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', gap: 6 }}>
          <span style={{ width: small ? 30 : 56, height: small ? 10 : 18, borderRadius: t.radius / 2, background: t.primaryColor }} />
          <span style={{ width: small ? 18 : 32, height: small ? 10 : 18, borderRadius: t.radius / 2, background: t.accentColor }} />
        </div>
        {!small && <div style={{ height: 30, borderRadius: t.radius / 1.5, background: t.mode === 'dark' ? '#172423' : '#fff', border: '1px solid ' + (t.mode === 'dark' ? '#233533' : '#e3e8ee') }} />}
      </div>
    </div>
  )
}
