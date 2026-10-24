import { useEffect, useState } from 'react'
import { useApp } from './context'

/** Countries for mobile numbers: ISO code, name, dialling code, usual number length (without the code). */
export const COUNTRIES: { iso: string; name: string; code: string; len?: number }[] = [
  { iso: 'IN', name: 'India', code: '91', len: 10 },
  { iso: 'AE', name: 'UAE', code: '971', len: 9 },
  { iso: 'SA', name: 'Saudi Arabia', code: '966', len: 9 },
  { iso: 'QA', name: 'Qatar', code: '974', len: 8 },
  { iso: 'OM', name: 'Oman', code: '968', len: 8 },
  { iso: 'KW', name: 'Kuwait', code: '965', len: 8 },
  { iso: 'BH', name: 'Bahrain', code: '973', len: 8 },
  { iso: 'NP', name: 'Nepal', code: '977', len: 10 },
  { iso: 'BD', name: 'Bangladesh', code: '880', len: 10 },
  { iso: 'LK', name: 'Sri Lanka', code: '94', len: 9 },
  { iso: 'BT', name: 'Bhutan', code: '975', len: 8 },
  { iso: 'MV', name: 'Maldives', code: '960', len: 7 },
  { iso: 'PK', name: 'Pakistan', code: '92', len: 10 },
  { iso: 'AF', name: 'Afghanistan', code: '93', len: 9 },
  { iso: 'MM', name: 'Myanmar', code: '95' },
  { iso: 'US', name: 'USA / Canada', code: '1', len: 10 },
  { iso: 'GB', name: 'United Kingdom', code: '44', len: 10 },
  { iso: 'IE', name: 'Ireland', code: '353', len: 9 },
  { iso: 'AU', name: 'Australia', code: '61', len: 9 },
  { iso: 'NZ', name: 'New Zealand', code: '64' },
  { iso: 'SG', name: 'Singapore', code: '65', len: 8 },
  { iso: 'MY', name: 'Malaysia', code: '60' },
  { iso: 'TH', name: 'Thailand', code: '66', len: 9 },
  { iso: 'ID', name: 'Indonesia', code: '62' },
  { iso: 'PH', name: 'Philippines', code: '63', len: 10 },
  { iso: 'CN', name: 'China', code: '86', len: 11 },
  { iso: 'JP', name: 'Japan', code: '81', len: 10 },
  { iso: 'KR', name: 'South Korea', code: '82' },
  { iso: 'DE', name: 'Germany', code: '49' },
  { iso: 'FR', name: 'France', code: '33', len: 9 },
  { iso: 'IT', name: 'Italy', code: '39' },
  { iso: 'ES', name: 'Spain', code: '34', len: 9 },
  { iso: 'NL', name: 'Netherlands', code: '31', len: 9 },
  { iso: 'RU', name: 'Russia', code: '7', len: 10 },
  { iso: 'ZA', name: 'South Africa', code: '27', len: 9 },
  { iso: 'KE', name: 'Kenya', code: '254', len: 9 },
  { iso: 'NG', name: 'Nigeria', code: '234', len: 10 },
  { iso: 'MU', name: 'Mauritius', code: '230', len: 8 },
]

const byIso = (iso?: string) => COUNTRIES.find(c => c.iso === iso)

/** Splits a stored number into country + local part. Indian numbers are stored as 10 digits, others as "+<code><number>". */
export function splitPhone(value: string | null | undefined, fallbackIso = 'IN') {
  const v = (value ?? '').trim()
  if (v.startsWith('+')) {
    const d = v.replace(/\D/g, '')
    const c = [...COUNTRIES].sort((a, b) => b.code.length - a.code.length).find(x => d.startsWith(x.code))
    if (c) return { iso: c.iso, local: d.slice(c.code.length) }
    return { iso: fallbackIso, local: d }
  }
  return { iso: v ? 'IN' : fallbackIso, local: v }
}

/** What gets saved: India → 10 digits (as before); any other country → "+<code><number>". */
export function joinPhone(iso: string, local: string) {
  let d = local.replace(/\D/g, '')
  const c = byIso(iso) ?? COUNTRIES[0]
  if (!d) return ''
  if (c.iso === 'IN') {
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
    return d
  }
  if (d.startsWith(c.code) && c.len && d.length === c.code.length + c.len) d = d.slice(c.code.length)
  d = d.replace(/^0+/, '')
  return '+' + c.code + d
}

/** Shows a stored number with its country code, e.g. "+91 98765 43210". */
export function formatPhone(value?: string | null) {
  if (!value) return ''
  const { iso, local } = splitPhone(value)
  const c = byIso(iso)
  return c ? `+${c.code} ${local}` : value
}

/**
 * Mobile number with a country picker. The workspace's country (Settings → Branding, default India +91) is chosen
 * automatically, so staff type only the number; pick another country for foreign patients.
 */
export function PhoneInput({ value, onChange, placeholder, autoFocus, ariaLabel, id }: {
  value: string | null | undefined; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; ariaLabel?: string; id?: string
}) {
  const { cfg } = useApp()
  const home = byIso(cfg['phone.country']) ? cfg['phone.country'] : 'IN'
  const initial = splitPhone(value, home)
  const [iso, setIso] = useState(initial.iso)
  const [local, setLocal] = useState(initial.local)
  // Follow changes from outside (form reset, a patient picked from search).
  useEffect(() => {
    if (joinPhone(iso, local) === (value ?? '')) return
    const s = splitPhone(value, home)
    setIso(s.iso); setLocal(s.local)
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  const c = byIso(iso) ?? COUNTRIES[0]
  const digits = local.replace(/\D/g, '').length
  const wrong = c.len && digits > 0 && digits !== c.len && !(c.iso === 'IN' && (digits === 11 || digits === 12))
  return (
    <span style={{ display: 'flex', gap: 6, width: '100%' }}>
      <select value={iso} aria-label="Country code" title={c.name} style={{ width: 'auto', flex: '0 0 auto', maxWidth: 120 }}
        onChange={e => { setIso(e.target.value); onChange(joinPhone(e.target.value, local)) }}>
        {COUNTRIES.map(x => <option key={x.iso} value={x.iso}>+{x.code} {x.name}</option>)}
      </select>
      <input id={id} inputMode="tel" value={local} autoFocus={autoFocus} aria-label={ariaLabel} data-no-translate
        placeholder={placeholder ?? (c.len ? `${c.len}-digit mobile` : 'Mobile number')} style={{ flex: 1, minWidth: 0, borderColor: wrong ? 'var(--warn)' : undefined }}
        title={wrong ? `${c.name} mobile numbers usually have ${c.len} digits` : undefined}
        onChange={e => { setLocal(e.target.value); onChange(joinPhone(iso, e.target.value)) }} />
    </span>
  )
}
