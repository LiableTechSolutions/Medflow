import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferred: InstallEvent | null = null
const listeners = new Set<() => void>()

/** Registers the service worker (production builds, https or localhost only) and remembers the browser's install prompt. */
export function registerPwa() {
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e as InstallEvent; listeners.forEach(f => f()) })
  window.addEventListener('appinstalled', () => { deferred = null; listeners.forEach(f => f()) })
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => { /* app still works without it */ }) })
}

/** Top-bar button shown only when the browser offers to install MedFlow as an app (phone home screen or desktop). */
export function InstallButton() {
  const [, tick] = useState(0)
  useEffect(() => { const f = () => tick(n => n + 1); listeners.add(f); return () => { listeners.delete(f) } }, [])
  if (!deferred) return null
  return (
    <button className="icon-btn" title="Install MedFlow as an app" onClick={async () => {
      const d = deferred; if (!d) return
      await d.prompt(); await d.userChoice; deferred = null; tick(n => n + 1)
    }}><Download size={18} /></button>
  )
}
