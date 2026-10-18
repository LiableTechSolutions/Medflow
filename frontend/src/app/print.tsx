import { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Cfg } from './context'

/** Every printable document type; each has its own template settings under print.<doc>.* in config. */
export const PRINT_DOCS: { key: string; label: string; defaultPaper: string }[] = [
  { key: 'prescription', label: 'Prescription', defaultPaper: 'A5' },
  { key: 'invoice', label: 'Invoice / receipt', defaultPaper: 'A4' },
  { key: 'lab', label: 'Lab report', defaultPaper: 'A4' },
  { key: 'pharmacy', label: 'Pharmacy bill', defaultPaper: '80mm' },
  { key: 'token', label: 'Queue token slip', defaultPaper: '80mm' },
  { key: 'report', label: 'Management reports', defaultPaper: 'A4-landscape' },
  { key: 'label', label: 'Sample barcode label', defaultPaper: '50x25' },
  { key: 'discharge', label: 'Discharge summary', defaultPaper: 'A4' },
  { key: 'otnotes', label: 'Operation notes', defaultPaper: 'A4' },
  { key: 'otconsent', label: 'Surgery consent form', defaultPaper: 'A4' },
  { key: 'otlist', label: 'OT list', defaultPaper: 'A4-landscape' },
]

export const PAPERS: Record<string, { label: string; size: string; margin: string; width: string }> = {
  A4: { label: 'A4 portrait', size: 'A4', margin: '12mm', width: '186mm' },
  'A4-landscape': { label: 'A4 landscape', size: 'A4 landscape', margin: '10mm', width: '277mm' },
  A5: { label: 'A5 portrait', size: 'A5', margin: '10mm', width: '128mm' },
  Letter: { label: 'US Letter', size: 'letter', margin: '12mm', width: '192mm' },
  '80mm': { label: 'Thermal 80 mm', size: '80mm auto', margin: '3mm', width: '74mm' },
  '50x25': { label: 'Label 50 × 25 mm', size: '50mm 25mm', margin: '1mm', width: '48mm' },
  '38x25': { label: 'Label 38 × 25 mm', size: '38mm 25mm', margin: '1mm', width: '36mm' },
}

/** Visual layouts available for every document. */
export const PRINT_STYLES: { key: string; label: string; description: string }[] = [
  { key: 'modern', label: 'Modern', description: 'Colour header band, rounded info cards, tinted tables' },
  { key: 'classic', label: 'Classic', description: 'Traditional letterhead with an accent rule' },
  { key: 'elegant', label: 'Elegant', description: 'Centred serif letterhead with double rules' },
  { key: 'minimal', label: 'Minimal', description: 'Monochrome, airy, ink-saving' },
]

export type PrintSettings = {
  paper: string; showLogo: boolean; showHeader: boolean; headerNote: string; footer: string
  showSignature: boolean; signatureLabel: string; fontSize: string; accent: string; showBorder: boolean; copies: number
  style: string; watermark: string; showPrintedOn: boolean
}

export function printSettings(cfg: Cfg, doc: string): PrintSettings {
  const d = PRINT_DOCS.find(x => x.key === doc)
  const g = (k: string, def: string) => cfg[`print.${doc}.${k}`] ?? def
  return {
    style: g('style', cfg['print.style'] ?? 'modern'),
    watermark: g('watermark', ''),
    showPrintedOn: g('showPrintedOn', doc === 'label' || doc === 'token' ? 'false' : 'true') === 'true',
    paper: g('paper', d?.defaultPaper ?? 'A4'),
    showLogo: g('showLogo', 'true') === 'true',
    showHeader: g('showHeader', doc === 'label' ? 'false' : 'true') === 'true',
    headerNote: g('headerNote', ''),
    footer: g('footer', doc === 'label' ? '' : doc === 'pharmacy' ? 'Thank you! Medicines once sold can be returned within 7 days with bill.' : 'This is a computer-generated document.'),
    showSignature: g('showSignature', doc === 'prescription' || doc === 'lab' || doc === 'discharge' ? 'true' : 'false') === 'true',
    signatureLabel: g('signatureLabel', doc === 'lab' ? 'Pathologist' : doc === 'prescription' || doc === 'discharge' ? "Treating doctor's signature" : 'Authorised signatory'),
    fontSize: g('fontSize', doc === 'label' ? '9' : doc === 'pharmacy' || doc === 'token' ? '11' : '13'),
    accent: g('accent', cfg['theme.primary'] ?? '#0f766e'),
    showBorder: g('showBorder', 'false') === 'true',
    copies: Number(g('copies', '1')) || 1,
  }
}

/** The letterhead + body + footer frame shared by all printouts (also used for live preview). */
export function PrintFrame({ cfg, doc, title, children, settings }: {
  cfg: Cfg; doc: string; title: string; children: ReactNode; settings?: PrintSettings
}) {
  const s = settings ?? printSettings(cfg, doc)
  const paper = PAPERS[s.paper] ?? PAPERS.A4
  const thermal = s.paper === '80mm' || s.paper === '50x25' || s.paper === '38x25'
  const style = thermal ? 'minimal' : s.style
  return (
    <div className={`pf pf-${style}${thermal ? ' pf-thermal' : ''}`}
      style={{ width: paper.width, fontSize: s.fontSize + 'px', ['--pf-accent' as string]: s.accent, border: s.showBorder ? '1px solid #cbd5d3' : undefined, padding: s.showBorder ? 12 : undefined }}>
      {s.watermark && <div className="pf-watermark">{s.watermark}</div>}
      {s.showHeader && (
        <div className={'pf-head' + (thermal ? ' thermal' : '')}>
          {s.showLogo && (cfg['brand.logo'] ? <img src={cfg['brand.logo']} alt="" className="pf-logo" /> : <div className="pf-logo pf-logo-txt">{(cfg['brand.name'] ?? 'M')[0]}</div>)}
          <div className="pf-brand-block">
            <div className="pf-brand">{cfg['brand.name']}</div>
            {cfg['brand.tagline'] && style !== 'minimal' && <div className="pf-tagline">{cfg['brand.tagline']}</div>}
            <div className="pf-sub">{cfg['brand.address']}{cfg['brand.phone'] ? ` · ${cfg['brand.phone']}` : ''}</div>
            {s.headerNote && <div className="pf-sub">{s.headerNote}</div>}
          </div>
          {!thermal && title && <div className="pf-title">{title}</div>}
        </div>
      )}
      {thermal && title && <div className="pf-title thermal">{title}</div>}
      <div className="pf-body">{children}</div>
      {s.showSignature && <div className="pf-sign"><div /><span>{s.signatureLabel}</span></div>}
      {(s.footer || s.showPrintedOn) && (
        <div className="pf-foot">
          {s.footer && <span>{s.footer}</span>}
          {s.showPrintedOn && <span className="pf-printed">Printed {new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>}
        </div>
      )}
    </div>
  )
}

/** Renders a document into a print-only container, applies the template's paper size and prints it. */
export function printDocument(cfg: Cfg, doc: string, title: string, body: ReactNode) {
  const s = printSettings(cfg, doc)
  const paper = PAPERS[s.paper] ?? PAPERS.A4
  document.getElementById('print-root')?.remove()
  document.getElementById('print-page-style')?.remove()
  const host = document.createElement('div')
  host.id = 'print-root'
  document.body.appendChild(host)
  const style = document.createElement('style')
  style.id = 'print-page-style'
  style.textContent = `@page { size: ${paper.size}; margin: ${paper.margin}; }`
  document.head.appendChild(style)
  const root = createRoot(host)
  root.render(<>{Array.from({ length: s.copies }).map((_, i) => (
    <div key={i} style={{ pageBreakAfter: i < s.copies - 1 ? 'always' : undefined }}>
      <PrintFrame cfg={cfg} doc={doc} title={title} settings={s}>{body}</PrintFrame>
    </div>
  ))}</>)
  setTimeout(() => {
    window.print()
    setTimeout(() => { root.unmount(); host.remove(); style.remove() }, 300)
  }, 150)
}
