/**
 * Label service on the screen. Every English label in the app is a key in the server's label bundles
 * (/api/v1/public/i18n/{locale}, editable per workspace in Settings → Language). When a language other than
 * English is active, this layer replaces English labels across all screens with the bundle's wording —
 * including labels with numbers or names inside ("Booked {0} at {1}"). Labels without a translation stay English.
 *
 * Patient and clinical data is never translated: only exact matches of known labels change, and anything inside
 * an element marked data-no-translate (or an editable field) is left alone.
 */
type Pattern = { re: RegExp; out: string }

let dict = new Map<string, string>()
let patterns: Pattern[] = []
let observer: MutationObserver | null = null

const ATTRS = ['placeholder', 'title', 'aria-label']
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'CODE', 'PRE', 'NOSCRIPT'])
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Load the active language's bundle (English label → translation). Dotted keys (nav.queue) are used by t() instead. */
export function setLabels(messages: Record<string, string>) {
  dict = new Map()
  patterns = []
  for (const [k, v] of Object.entries(messages)) {
    if (!v || v === k || /^[\w-]+(\.[\w-]+)+$/.test(k)) continue
    if (/\{\d+\}/.test(k)) {
      const re = new RegExp('^' + esc(k).replace(/\\\{(\d+)\\\}/g, '(.+?)') + '$', 's')
      patterns.push({ re, out: v })
    } else dict.set(k, v)
  }
  // Longer patterns first, so the most specific one wins.
  patterns.sort((a, b) => b.re.source.length - a.re.source.length)
}

/** Translate one label (also usable directly in code, e.g. for toasts and window titles). */
export function tr(text: string): string {
  if (!dict.size) return text
  const core = text.trim()
  if (!core || !/[A-Za-z]/.test(core)) return text
  // Labels written across several lines in code arrive with line breaks and indentation.
  const key = core.replace(/\s+/g, ' ')
  const found = dict.get(key) ?? dict.get(key.charAt(0).toUpperCase() + key.slice(1)) ?? viaPattern(key)
  if (found === undefined) return text
  const lead = text.slice(0, text.indexOf(core)), trail = text.slice(text.indexOf(core) + core.length)
  return lead + found + trail
}

function viaPattern(s: string): string | undefined {
  for (const p of patterns) {
    const m = p.re.exec(s)
    if (m) return p.out.replace(/\{(\d+)\}/g, (_, i) => tr(m[Number(i) + 1] ?? ''))
  }
  return undefined
}

function skipped(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    if (SKIP_TAGS.has(e.tagName) || (e as HTMLElement).isContentEditable || e.hasAttribute('data-no-translate')) return true
  }
  return false
}

function translateText(node: Text) {
  const v = node.nodeValue
  if (!v || !/[A-Za-z]/.test(v) || skipped(node.parentElement)) return
  const t = tr(v)
  if (t !== v) node.nodeValue = t
}

function translateElement(el: Element) {
  if (skipped(el)) return
  for (const a of ATTRS) {
    const v = el.getAttribute(a)
    if (v && /[A-Za-z]/.test(v)) { const t = tr(v); if (t !== v) el.setAttribute(a, t) }
  }
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) translateText(n as Text)
    else for (const a of ATTRS) {
      const e = n as Element, v = e.getAttribute(a)
      if (v && /[A-Za-z]/.test(v) && !skipped(e)) { const t = tr(v); if (t !== v) e.setAttribute(a, t) }
    }
  }
}

/** Start applying labels to everything on screen, now and as screens change. */
export function startTranslating() {
  if (observer || !dict.size) return
  translateElement(document.body)
  document.title = tr(document.title)
  observer = new MutationObserver(records => {
    for (const r of records) {
      if (r.type === 'characterData') translateText(r.target as Text)
      else if (r.type === 'attributes') { if (r.target instanceof Element) translateElement(r.target) }
      else r.addedNodes.forEach(n => n.nodeType === Node.TEXT_NODE ? translateText(n as Text) : n instanceof Element && translateElement(n))
    }
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS })
}

export function stopTranslating() {
  observer?.disconnect()
  observer = null
}
