import { useEffect, useState } from 'react'
import { Plus, RotateCcw, Save, X } from 'lucide-react'
import { api } from '../api'
import { Cfg, useApp } from '../app/context'
import { PAPERS, PRINT_DOCS, PRINT_STYLES, PrintFrame, printSettings } from '../app/print'
import { DischargeBody, InvoiceBody, LabBody, LabelBody, PharmacyBody, PrescriptionBody, ReportBody, SAMPLE, TokenBody } from '../app/printDocs'
import { Switch } from '../app/ui'
import { OT_SAMPLE, OtConsentBody, OtListBody, OtNotesBody } from '../app/otPrint'
import { invalidateLocales, LanguagePicker } from '../app/LanguagePicker'

export { Access, ROLE_LABELS, roleLabel, Users } from './UsersAccess'

function DocPreview({ cfg, doc }: { cfg: Cfg; doc: string }) {
  const body = {
    prescription: <PrescriptionBody p={SAMPLE.patient} e={SAMPLE.encounter} />,
    invoice: <InvoiceBody d={SAMPLE.invoice} />,
    lab: <LabBody o={SAMPLE.lab} />,
    pharmacy: <PharmacyBody s={SAMPLE.sale} />,
    token: <TokenBody t={SAMPLE.token} queue="General OPD" />,
    report: <ReportBody r={SAMPLE.report} />,
    label: <LabelBody o={SAMPLE.lab} />,
    discharge: <DischargeBody d={SAMPLE.discharge} summary={SAMPLE.dischargeText} />,
    otnotes: <OtNotesBody d={OT_SAMPLE} />,
    otconsent: <OtConsentBody c={OT_SAMPLE.case} />,
    otlist: <OtListBody cases={[OT_SAMPLE.case]} date={OT_SAMPLE.case.scheduledAt} />,
  }[doc]
  const title = PRINT_DOCS.find(d => d.key === doc)?.label ?? ''
  return <div className="print-preview"><PrintFrame cfg={cfg} doc={doc} title={title}>{body}</PrintFrame></div>
}

export function PrintTemplates() {
  const { cfg, reload, toast } = useApp()
  const [doc, setDoc] = useState('prescription')
  const [draft, setDraft] = useState<Cfg>(cfg)
  useEffect(() => setDraft(cfg), [cfg])
  const s = printSettings(draft, doc)
  const set = (k: string, v: string | boolean | number) => setDraft({ ...draft, [`print.${doc}.${k}`]: String(v) })
  const save = async () => {
    const keys = Object.fromEntries(Object.entries(draft).filter(([k]) => k.startsWith(`print.${doc}.`)))
    await api.saveConfig(keys); await reload(); toast('Print template saved')
  }
  const applyStyleToAll = async () => {
    const keys: Record<string, string> = { 'print.style': s.style }
    PRINT_DOCS.forEach(d => { keys[`print.${d.key}.style`] = s.style; keys[`print.${d.key}.accent`] = s.accent })
    await api.saveConfig(keys); await reload(); toast(`${PRINT_STYLES.find(x => x.key === s.style)?.label} style applied to every document`)
  }
  const thermal = ['80mm', '50x25', '38x25'].includes(s.paper)
  return (
    <div className="split" style={{ ['--cols' as string]: 'minmax(min(320px, 100%), 1fr) minmax(0, 1.4fr)' }}>
      <div className="stack">
        <div className="card card-pad">
          <div className="small bold muted" style={{ marginBottom: 8 }}>Document</div>
          <div className="row" style={{ gap: 6 }}>{PRINT_DOCS.map(d => <button key={d.key} className={'btn sm ' + (doc === d.key ? '' : 'secondary')} onClick={() => setDoc(d.key)}>{d.label}</button>)}</div>
        </div>
        <div className="card card-pad stack" style={{ gap: 10 }}>
          <div className="row"><b>Style</b><span className="spacer" />{!thermal && <button className="btn ghost sm" onClick={applyStyleToAll}>Apply to all documents</button>}</div>
          {thermal ? <div className="small muted">Thermal and label paper always use the compact monochrome layout.</div> : (
            <div className="grid g2">
              {PRINT_STYLES.map(st => (
                <button key={st.key} className="card" onClick={() => set('style', st.key)}
                  style={{ padding: 8, cursor: 'pointer', font: 'inherit', color: 'inherit', textAlign: 'left', outline: s.style === st.key ? '2px solid var(--primary)' : 'none' }}>
                  <div className="style-thumb"><div><PrintFrame cfg={draft} doc="invoice" title="Invoice" settings={{ ...printSettings(draft, 'invoice'), style: st.key, paper: 'A4', accent: s.accent, watermark: '' }}><InvoiceBody d={SAMPLE.invoice} /></PrintFrame></div></div>
                  <b className="small" style={{ display: 'block', marginTop: 6 }}>{st.label}</b><span className="small muted">{st.description}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="card card-pad stack" style={{ gap: 12 }}>
          <label className="field">Paper size<select value={s.paper} onChange={e => set('paper', e.target.value)}>{Object.entries(PAPERS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}</select></label>
          <div className="row"><Switch checked={s.showHeader} onChange={v => set('showHeader', v)} /> Letterhead (name, address, phone)</div>
          <div className="row"><Switch checked={s.showLogo} onChange={v => set('showLogo', v)} /> Show logo</div>
          <label className="field">Header note<input placeholder="e.g. Reg. No. MH-12345 · GSTIN 27ABCDE1234F1Z5" value={s.headerNote} onChange={e => set('headerNote', e.target.value)} /></label>
          <label className="field">Footer text<textarea rows={2} value={s.footer} onChange={e => set('footer', e.target.value)} /></label>
          <div className="row"><Switch checked={s.showSignature} onChange={v => set('showSignature', v)} /> Signature line</div>
          <div className="row"><Switch checked={s.showPrintedOn} onChange={v => set('showPrintedOn', v)} /> “Printed on” date &amp; time</div>
          <label className="field">Watermark<select value={s.watermark} onChange={e => set('watermark', e.target.value)}>
            {['', 'COPY', 'DUPLICATE', 'PAID', 'DRAFT', 'CONFIDENTIAL', 'ORIGINAL'].map(w => <option key={w} value={w}>{w || 'None'}</option>)}</select></label>
          {s.showSignature && <label className="field">Signature label<input value={s.signatureLabel} onChange={e => set('signatureLabel', e.target.value)} /></label>}
          <div className="form-grid">
            <label className="field">Font size: {s.fontSize}px<input type="range" min={9} max={16} value={s.fontSize} onChange={e => set('fontSize', e.target.value)} /></label>
            <label className="field">Accent color<input type="color" value={s.accent} onChange={e => set('accent', e.target.value)} style={{ padding: 2, height: 38 }} /></label>
            <label className="field">Copies<input type="number" min={1} max={4} value={s.copies} onChange={e => set('copies', Math.max(1, Math.min(4, Number(e.target.value))))} /></label>
            <div className="row" style={{ alignSelf: 'end' }}><Switch checked={s.showBorder} onChange={v => set('showBorder', v)} /> Page border</div>
          </div>
          <div className="row"><button className="btn" onClick={save}><Save size={16} /> Save template</button><button className="btn secondary" onClick={() => setDraft(cfg)}><RotateCcw size={16} /> Discard</button></div>
        </div>
      </div>
      <div className="card card-pad stack">
        <div className="row"><b>Live preview</b><span className="spacer" /><span className="small muted">Sample data · {PAPERS[s.paper]?.label}</span></div>
        <DocPreview cfg={draft} doc={doc} />
      </div>
    </div>
  )
}

export function Languages() {
  const { toast, cfg, reload, reloadMessages, setLocale, locale } = useApp()
  const [locales, setLocales] = useState<{ code: string; name: string; native: string }[]>([])
  const [edit, setEdit] = useState('hi')
  const [rows, setRows] = useState<{ key: string; english: string; base: string; override: string }[]>([])
  const [changes, setChanges] = useState<Record<string, string>>({})
  const [q, setQ] = useState('')
  useEffect(() => { api.locales().then(setLocales) }, [])
  useEffect(() => { api.i18nEditor(edit).then(setRows); setChanges({}) }, [edit])
  const save = async () => {
    await api.saveI18n(edit, changes); setChanges({}); setRows(await api.i18nEditor(edit)); await reloadMessages(); toast('Translations saved')
  }
  const setDefault = async (code: string) => { await api.saveConfig({ 'i18n.default': code }); await reload(); toast('Default language updated') }
  const shown = rows.filter(r => !q || (r.key + r.english + r.base + r.override).toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="stack">
      <div className="card card-pad row">
        <div><b>Default language for this workspace</b><div className="small muted">Users can still switch from the top bar; their choice is remembered on their device.</div></div>
        <span className="spacer" />
        <div className="seg">{locales.map(l => <button key={l.code} className={(cfg['i18n.default'] ?? 'en') === l.code ? 'active' : ''} onClick={() => setDefault(l.code)}>{l.native}</button>)}</div>
        <LanguagePicker />
      </div>
      <AddLanguage locales={locales} onChange={l => { setLocales(l); invalidateLocales() }} />
      <div className="card">
        <div className="card-head">
          <div className="row"><h3>Translations</h3><select value={edit} onChange={e => setEdit(e.target.value)}>{locales.filter(l => l.code !== 'en').map(l => <option key={l.code} value={l.code}>{l.name} ({l.native})</option>)}</select></div>
          <div className="row"><input placeholder="Search keys or text" value={q} onChange={e => setQ(e.target.value)} />
            <button className="btn sm" disabled={!Object.keys(changes).length} onClick={save}><Save size={14} /> Save {Object.keys(changes).length || ''}</button></div>
        </div>
        <div className="tbl-wrap" style={{ maxHeight: 520 }} data-no-translate>
          <table className="tbl">
            <thead><tr><th>Key</th><th>English</th><th>Default translation</th><th>Your wording (overrides default)</th></tr></thead>
            <tbody>{shown.map(r => (
              <tr key={r.key}><td className="mono small muted">{r.key}</td><td>{r.english}</td><td>{r.base}</td>
                <td><input style={{ width: '100%' }} placeholder={r.base} value={changes[r.key] ?? r.override} onChange={e => setChanges({ ...changes, [r.key]: e.target.value })} /></td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function AddLanguage({ locales, onChange }: { locales: { code: string; name: string; native: string; custom?: string }[]; onChange: (l: { code: string; name: string; native: string }[]) => void }) {
  const { toast } = useApp()
  const [f, setF] = useState({ code: '', name: '', native: '' })
  const add = async () => {
    try { onChange(await api.addLocale(f)); setF({ code: '', name: '', native: '' }); toast('Language added — translate its labels below') }
    catch (e) { toast((e as Error).message, true) }
  }
  const remove = async (code: string) => {
    if (!confirm('Remove this language and its translations?')) return
    try { onChange(await api.removeLocale(code)); toast('Language removed') } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <div className="card">
      <div className="card-head"><div><h3>Languages</h3><div className="small muted">Every label in the app comes from this label service. Add a language, then translate its labels below — anything not yet translated shows in English.</div></div></div>
      <div className="card-pad stack" style={{ gap: 10 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {locales.map(l => <span key={l.code} className="chip on" data-no-translate>{l.native} <span className="muted">({l.code})</span>
            {l.custom && <button title="Remove" onClick={() => remove(l.code)}><X size={12} /></button>}</span>)}
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <input style={{ width: 110 }} placeholder="Code (e.g. mr)" value={f.code} onChange={e => setF({ ...f, code: e.target.value })} />
          <input style={{ width: 160 }} placeholder="Name (e.g. Marathi)" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />
          <input style={{ width: 160 }} placeholder="Native name (e.g. मराठी)" value={f.native} onChange={e => setF({ ...f, native: e.target.value })} />
          <button className="btn sm" onClick={add}><Plus size={14} /> Add language</button>
        </div>
      </div>
    </div>
  )
}
