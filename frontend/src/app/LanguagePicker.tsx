import { useEffect, useState } from 'react'
import { Languages } from 'lucide-react'
import { api } from '../api'
import { useApp } from './context'

type Locale = { code: string; name: string; native: string; custom?: string }

let cache: Promise<Locale[]> | null = null
export function invalidateLocales() { cache = null }
export function useLocales(): Locale[] {
  const [list, setList] = useState<Locale[]>([])
  useEffect(() => {
    if (!cache) cache = api.locales().catch(() => [{ code: 'en', name: 'English', native: 'English' }])
    cache.then(setList)
  }, [])
  return list
}

/** Language switch from the label service: a one-click toggle for two languages, a dropdown for more. */
export function LanguagePicker({ className = 'btn secondary sm' }: { className?: string }) {
  const { locale, setLocale } = useApp()
  const list = useLocales()
  if (list.length < 2) return null
  if (list.length === 2) {
    const other = list.find(l => l.code !== locale) ?? list[0]
    return <button type="button" className={className} title={other.name} onClick={() => setLocale(other.code)}><Languages size={15} /> {other.native}</button>
  }
  return (
    <label className="row" style={{ gap: 6 }} title="Language">
      <Languages size={15} className="muted" />
      <select value={locale} onChange={e => setLocale(e.target.value)} data-no-translate>
        {list.map(l => <option key={l.code} value={l.code}>{l.native}</option>)}
      </select>
    </label>
  )
}
