import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react'
import { api, OtChecklistGroup, OtNoteField, OtSettings } from '../api'
import { useApp } from '../app/context'
import { CONSENT_PLACEHOLDERS, fillConsent, OT_SAMPLE } from '../app/otPrint'

const PHASE_HELP: Record<string, string> = {
  preop: 'Items marked * are needed before the patient enters the theatre.',
  signIn: 'Items marked * are needed before the patient enters the theatre.',
  timeOut: 'Items marked * are needed before incision (Start surgery).',
  signOut: 'Items marked * are needed before the patient leaves the theatre.',
}

function move<T>(list: T[], i: number, by: number) {
  const j = i + by
  if (j < 0 || j >= list.length) return list
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]]
  return out
}

/** OT → OT set-up (administrators): checklist, consent wording, lists, note fields and case numbering. */
export default function OtSetup() {
  const { toast } = useApp()
  const [s, setS] = useState<OtSettings | null>(null)
  useEffect(() => { api.ot.settings().then(setS) }, [])
  if (!s) return null
  const save = async (part: Partial<OtSettings>, msg: string) => {
    try { setS(await api.ot.saveSettings(part)); toast(msg) } catch (e) { toast((e as Error).message, true) }
  }
  const reset = async (part: string, msg: string) => {
    if (!confirm('Restore the default? Your changes to this section will be lost.')) return
    try { setS(await api.ot.resetSettings(part)); toast(msg) } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <div className="stack">
      <Checklist value={s.checklist} onSave={v => save({ checklist: v }, 'Checklist saved')} onReset={() => reset('checklist', 'Checklist restored')} />
      <Consent s={s} onSave={(en, hi) => save({ consentEn: en, consentHi: hi }, 'Consent wording saved')}
        onReset={async () => { await reset('consentEn', 'Consent wording restored'); setS(await api.ot.resetSettings('consentHi')) }} />
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <ListEditor title="Anaesthesia types" hint="Offered when scheduling a case and on procedures." value={s.anaesthesiaTypes}
          onSave={v => save({ anaesthesiaTypes: v }, 'Anaesthesia types saved')} onReset={() => reset('anaesthesiaTypes', 'Anaesthesia types restored')} />
        <ListEditor title="Theatre types" hint="Used when adding a theatre." value={s.theatreTypes}
          onSave={v => save({ theatreTypes: v }, 'Theatre types saved')} onReset={() => reset('theatreTypes', 'Theatre types restored')} />
      </div>
      <NoteFields value={s.noteFields} onSave={v => save({ noteFields: v }, 'OT note fields saved')} onReset={() => reset('noteFields', 'Note fields restored')} />
      <Numbering s={s} onSave={(casePrefix, caseDigits) => save({ casePrefix, caseDigits }, 'Case numbering saved')} />
    </div>
  )
}

function Head({ title, hint, dirty, onSave, onReset }: { title: string; hint?: string; dirty: boolean; onSave: () => void; onReset?: () => void }) {
  return (
    <div className="card-head">
      <div><h3>{title}</h3>{hint && <div className="small muted">{hint}</div>}</div>
      <div className="row">
        {onReset && <button className="btn ghost sm" onClick={onReset}><RotateCcw size={13} /> Default</button>}
        <button className="btn sm" disabled={!dirty} onClick={onSave}><Save size={13} /> Save</button>
      </div>
    </div>
  )
}

function Checklist({ value, onSave, onReset }: { value: OtChecklistGroup[]; onSave: (v: OtChecklistGroup[]) => void; onReset: () => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const dirty = JSON.stringify(v) !== JSON.stringify(value)
  const setGroup = (gi: number, g: OtChecklistGroup) => setV(v.map((x, i) => i === gi ? g : x))
  return (
    <div className="card">
      <Head title="Surgical safety checklist" hint="Change the wording, add or remove items, and choose which items must be ticked (*) before the case can move on."
        dirty={dirty} onSave={() => onSave(v)} onReset={onReset} />
      <div className="card-pad grid g2" style={{ alignItems: 'start' }}>
        {v.map((g, gi) => (
          <div key={g.phase} className="check-group stack" style={{ gap: 8 }}>
            <div className="form-grid">
              <label className="field">Section title<input value={g.title} onChange={e => setGroup(gi, { ...g, title: e.target.value })} /></label>
              <label className="field">When<input value={g.when} onChange={e => setGroup(gi, { ...g, when: e.target.value })} /></label>
            </div>
            <div className="small muted">{PHASE_HELP[g.phase]}</div>
            {g.items.map((it, ii) => (
              <div key={ii} className="row" style={{ gap: 6 }}>
                <input style={{ flex: 1 }} value={it.label} onChange={e => setGroup(gi, { ...g, items: g.items.map((x, j) => j === ii ? { ...x, label: e.target.value } : x) })} />
                <label className="row small" style={{ gap: 4 }} title="Must be ticked before moving on"><input type="checkbox" checked={it.required}
                  onChange={e => setGroup(gi, { ...g, items: g.items.map((x, j) => j === ii ? { ...x, required: e.target.checked } : x) })} /> Required</label>
                <button className="icon-btn" title="Move up" onClick={() => setGroup(gi, { ...g, items: move(g.items, ii, -1) })}><ArrowUp size={13} /></button>
                <button className="icon-btn" title="Move down" onClick={() => setGroup(gi, { ...g, items: move(g.items, ii, 1) })}><ArrowDown size={13} /></button>
                <button className="icon-btn" title="Remove" onClick={() => setGroup(gi, { ...g, items: g.items.filter((_, j) => j !== ii) })}><Trash2 size={13} /></button>
              </div>
            ))}
            <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setGroup(gi, { ...g, items: [...g.items, { key: '', label: '', required: false }] })}><Plus size={13} /> Add item</button>
          </div>
        ))}
      </div>
    </div>
  )
}

function Consent({ s, onSave, onReset }: { s: OtSettings; onSave: (en: string, hi: string) => void; onReset: () => void }) {
  const { cfg } = useApp()
  const [lang, setLang] = useState<'en' | 'hi'>('en')
  const [en, setEn] = useState(s.consentEn)
  const [hi, setHi] = useState(s.consentHi)
  useEffect(() => { setEn(s.consentEn); setHi(s.consentHi) }, [s.consentEn, s.consentHi])
  const dirty = en !== s.consentEn || hi !== s.consentHi
  const text = lang === 'en' ? en : hi
  return (
    <div className="card">
      <Head title="Consent form wording" hint="Printed on the surgery consent form. Placeholders are filled in for each patient." dirty={dirty} onSave={() => onSave(en, hi)} onReset={onReset} />
      <div className="card-pad split" style={{ gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr)' }}>
        <div className="stack" style={{ gap: 8 }}>
          <div className="seg" style={{ alignSelf: 'flex-start' }}>
            <button className={lang === 'en' ? 'active' : ''} onClick={() => setLang('en')}>English</button>
            <button className={lang === 'hi' ? 'active' : ''} onClick={() => setLang('hi')}>हिन्दी</button>
          </div>
          <textarea rows={14} value={text} onChange={e => lang === 'en' ? setEn(e.target.value) : setHi(e.target.value)} style={{ lineHeight: 1.5 }} />
          <div className="small muted">Leave a blank line between paragraphs. Leave the Hindi text empty to print English only.</div>
          <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
            {CONSENT_PLACEHOLDERS.map(([k, l]) => <button key={k} className="chip mono" style={{ textTransform: 'none' }} title={l}
              onClick={() => lang === 'en' ? setEn(en + k) : setHi(hi + k)}>{k}</button>)}
          </div>
        </div>
        <div className="card card-pad small" style={{ lineHeight: 1.6, background: 'var(--surface-2)' }}>
          <b>Preview with a sample patient</b>
          {fillConsent(text || en, OT_SAMPLE.case, cfg['brand.name'] ?? '', lang === 'hi' && !!hi).split(/\n\s*\n/).map((p, i) => <p key={i} style={{ marginTop: 8 }}>{p}</p>)}
        </div>
      </div>
    </div>
  )
}

function ListEditor({ title, hint, value, onSave, onReset }: { title: string; hint: string; value: string[]; onSave: (v: string[]) => void; onReset: () => void }) {
  const [v, setV] = useState(value)
  const [add, setAdd] = useState('')
  useEffect(() => setV(value), [value])
  const dirty = JSON.stringify(v) !== JSON.stringify(value)
  const push = () => { const x = add.trim().toUpperCase(); if (x && !v.includes(x)) setV([...v, x]); setAdd('') }
  return (
    <div className="card">
      <Head title={title} hint={hint} dirty={dirty} onSave={() => onSave(v)} onReset={onReset} />
      <div className="card-pad stack" style={{ gap: 10 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {v.map(x => <span key={x} className="chip on">{x}<button title="Remove" onClick={() => setV(v.filter(y => y !== x))}><X size={12} /></button></span>)}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <input style={{ flex: 1 }} placeholder="Add a new one" value={add} onChange={e => setAdd(e.target.value)} onKeyDown={e => e.key === 'Enter' && push()} />
          <button className="btn secondary sm" onClick={push}><Plus size={13} /> Add</button>
        </div>
      </div>
    </div>
  )
}

function NoteFields({ value, onSave, onReset }: { value: OtNoteField[]; onSave: (v: OtNoteField[]) => void; onReset: () => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const dirty = JSON.stringify(v) !== JSON.stringify(value)
  const set = (i: number, patch: Partial<OtNoteField>) => setV(v.map((x, j) => j === i ? { ...x, ...patch } : x))
  return (
    <div className="card">
      <Head title="OT note fields" hint="Rename or hide the standard fields, and add your own. Hidden fields keep any values already recorded."
        dirty={dirty} onSave={() => onSave(v)} onReset={onReset} />
      <table className="tbl">
        <thead><tr><th>Label</th><th>Type</th><th>Shown</th><th /></tr></thead>
        <tbody>{v.map((f, i) => (
          <tr key={f.key + i}>
            <td><input style={{ width: '100%' }} value={f.label} onChange={e => set(i, { label: e.target.value })} />
              {f.builtin && <div className="small muted">Standard field</div>}</td>
            <td>{f.builtin ? <span className="small muted">{f.type}</span> : (
              <select value={f.type} onChange={e => set(i, { type: e.target.value as OtNoteField['type'] })}>
                <option value="text">Short text</option><option value="textarea">Long text</option><option value="number">Number</option><option value="yesno">Yes / No</option></select>)}</td>
            <td><button className="icon-btn" title={f.visible ? 'Hide' : 'Show'} onClick={() => set(i, { visible: !f.visible })}>{f.visible ? <Eye size={15} /> : <EyeOff size={15} className="muted" />}</button></td>
            <td className="right" style={{ whiteSpace: 'nowrap' }}>
              <button className="icon-btn" title="Move up" onClick={() => setV(move(v, i, -1))}><ArrowUp size={13} /></button>
              <button className="icon-btn" title="Move down" onClick={() => setV(move(v, i, 1))}><ArrowDown size={13} /></button>
              {!f.builtin && <button className="icon-btn" title="Remove" onClick={() => setV(v.filter((_, j) => j !== i))}><Trash2 size={13} /></button>}
            </td>
          </tr>
        ))}</tbody>
      </table>
      <div className="card-pad"><button className="btn ghost sm" onClick={() => setV([...v, { key: '', label: '', type: 'text', visible: true, builtin: false }])}><Plus size={13} /> Add field</button></div>
    </div>
  )
}

function Numbering({ s, onSave }: { s: OtSettings; onSave: (prefix: string, digits: number) => void }) {
  const [prefix, setPrefix] = useState(s.casePrefix)
  const [digits, setDigits] = useState(s.caseDigits)
  useEffect(() => { setPrefix(s.casePrefix); setDigits(s.caseDigits) }, [s.casePrefix, s.caseDigits])
  const year = new Date().getFullYear()
  const sample = prefix.replace('{YYYY}', String(year)).replace('{YY}', String(year % 100).padStart(2, '0')) + '1'.padStart(digits, '0')
  return (
    <div className="card">
      <Head title="Case numbering" hint="Applies to new cases. Use {YYYY} or {YY} in the prefix to restart numbering each year." dirty={prefix !== s.casePrefix || digits !== s.caseDigits}
        onSave={() => onSave(prefix, digits)} />
      <div className="card-pad form-grid">
        <label className="field">Prefix<input value={prefix} onChange={e => setPrefix(e.target.value)} placeholder="OT-{YYYY}-" /></label>
        <label className="field">Digits<input type="number" min={3} max={8} value={digits} onChange={e => setDigits(Number(e.target.value))} /></label>
        <div className="field full">Next case looks like <b className="mono">{sample}</b></div>
      </div>
    </div>
  )
}
