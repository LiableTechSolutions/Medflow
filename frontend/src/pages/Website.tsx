import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, ExternalLink, Eye, Plus, Save, Sparkles, Trash2 } from 'lucide-react'
import { api, Doctor, Page, Section } from '../api'
import { useApp, useT } from '../app/context'
import { PageHead, Status } from '../app/ui'
import { SiteSections } from './PublicSite'

const LIBRARY: { type: string; label: string; make: () => Section }[] = [
  { type: 'hero', label: 'Hero banner', make: () => ({ type: 'hero', heading: 'Your headline here', sub: 'A short supporting sentence.', cta: 'Book appointment' }) },
  { type: 'stats', label: 'Stats strip', make: () => ({ type: 'stats', items: [{ value: '10k+', label: 'Patients' }, { value: '12', label: 'Doctors' }, { value: '24/7', label: 'Emergency' }, { value: '4.9', label: 'Rating' }] }) },
  { type: 'services', label: 'Services grid', make: () => ({ type: 'services', heading: 'Our services', items: [{ title: 'Service', text: 'Describe it.' }] }) },
  { type: 'doctors', label: 'Doctor profiles', make: () => ({ type: 'doctors', heading: 'Meet our doctors' }) },
  { type: 'testimonials', label: 'Testimonials', make: () => ({ type: 'testimonials', heading: 'What patients say', items: [{ quote: 'Great care.', name: 'A patient' }] }) },
  { type: 'text', label: 'Text block', make: () => ({ type: 'text', heading: 'About us', sub: 'Tell your story.' }) },
  { type: 'booking', label: 'Booking form', make: () => ({ type: 'booking', heading: 'Book a visit' }) },
]
const ITEM_FIELDS: Record<string, string[]> = { stats: ['value', 'label'], services: ['title', 'text'], testimonials: ['quote', 'name'] }
const TEMPLATES: Record<string, Section[]> = {
  'Multi-specialty clinic': [LIBRARY[0].make(), LIBRARY[1].make(), LIBRARY[2].make(), LIBRARY[3].make(), LIBRARY[6].make()],
  'Diagnostic lab': [
    { type: 'hero', heading: 'Accurate reports. Home sample collection.', sub: 'NABL-standard lab with reports on WhatsApp in 24 hours.', cta: 'Book a test' },
    { type: 'services', heading: 'Popular packages', items: [{ title: 'Full body check', text: '72 parameters · ₹1,999' }, { title: 'Diabetes care', text: 'HbA1c, FBS, lipid profile · ₹899' }, { title: 'Thyroid profile', text: 'T3, T4, TSH · ₹499' }] },
    { type: 'booking', heading: 'Book home collection' },
  ],
  'Campaign landing page': [
    { type: 'hero', heading: 'Free heart check-up camp this Sunday', sub: 'ECG, BP and cardiologist consult at no cost. Limited slots.', cta: 'Reserve my slot' },
    { type: 'booking', heading: 'Reserve your slot' },
  ],
}

export default function Website() {
  const { cfg, toast } = useApp()
  const t = useT()
  const [pages, setPages] = useState<Page[]>([])
  const [cur, setCur] = useState<Page | null>(null)
  const [active, setActive] = useState<number | null>(0)
  const [doctors, setDoctors] = useState<Doctor[]>([])
  const load = () => api.pages().then(l => { setPages(l); setCur(c => c ? l.find(p => p.slug === c.slug) ?? c : l[0] ?? null) })
  useEffect(() => { load(); api.doctors().then(setDoctors) }, [])
  if (!cur) return null

  const sections = cur.sections ?? []
  const setSections = (s: Section[]) => setCur({ ...cur, sections: s })
  const upd = (i: number, patch: Partial<Section>) => setSections(sections.map((s, j) => j === i ? { ...s, ...patch } : s))
  const move = (i: number, d: number) => { const s = [...sections]; const [x] = s.splice(i, 1); s.splice(i + d, 0, x); setSections(s); setActive(i + d) }
  const save = async (status: string) => {
    try { const p = await api.savePage({ ...cur, status }); setCur(p); load(); toast(status === 'PUBLISHED' ? 'Published — live on your website' : 'Draft saved') }
    catch (e) { toast((e as Error).message, true) }
  }
  const newPage = (tpl: string) => {
    const slug = tpl.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + (pages.length + 1)
    setCur({ slug, title: tpl, status: 'DRAFT', sections: TEMPLATES[tpl].map(s => ({ ...s })) }); setActive(0)
  }
  const aiWrite = (i: number) => {
    const s = sections[i]; const brand = cfg['brand.name'] ?? 'our clinic'
    if (s.type === 'hero') upd(i, { heading: `Expert care, minus the waiting room`, sub: `${brand} brings doctors, diagnostics and pharmacy together — book in 30 seconds and track your turn live on your phone.` })
    else if (s.type === 'text') upd(i, { sub: `${brand} was founded to make quality healthcare simple. Our specialists, in-house lab and pharmacy work from one shared record, so you never repeat your history twice.` })
    toast('Draft copy generated — review before publishing')
  }
  const site = { config: cfg, page: cur, doctors: doctors.filter(d => d.active) }

  return (
    <>
      <PageHead title={t('page.website')} sub="Build your clinic website and campaign landing pages — bookings flow straight into the calendar">
        <select value={cur.slug} onChange={e => { const p = pages.find(x => x.slug === e.target.value); if (p) { setCur(p); setActive(0) } }}>
          {pages.map(p => <option key={p.slug} value={p.slug}>/{p.slug} — {p.title}</option>)}
          {!pages.some(p => p.slug === cur.slug) && <option value={cur.slug}>/{cur.slug} (new)</option>}
        </select>
        <select value="" onChange={e => e.target.value && newPage(e.target.value)}><option value="">+ New page from template…</option>{Object.keys(TEMPLATES).map(t => <option key={t}>{t}</option>)}</select>
        <a className="btn secondary" href={'/site/' + cur.slug} target="_blank" rel="noreferrer"><ExternalLink size={16} /> View live</a>
        <button className="btn secondary" onClick={() => save('DRAFT')}><Save size={16} /> Save draft</button>
        <button className="btn" onClick={() => save('PUBLISHED')}><Eye size={16} /> Publish</button>
      </PageHead>
      <div className="builder">
        <div className="stack" style={{ gap: 10 }}>
          <div className="card card-pad stack" style={{ gap: 10 }}>
            <div className="row"><b>Page settings</b><span className="spacer" /><Status s={cur.status} /></div>
            <label className="field">Title<input value={cur.title} onChange={e => setCur({ ...cur, title: e.target.value })} /></label>
            <label className="field">URL slug<input value={cur.slug} disabled={!!cur.id} onChange={e => setCur({ ...cur, slug: e.target.value })} /></label>
          </div>
          {sections.map((s, i) => (
            <div key={i} className={'section-card' + (active === i ? ' active' : '')} onClick={() => setActive(i)}>
              <div className="row">
                <b>{LIBRARY.find(l => l.type === s.type)?.label ?? s.type}</b><span className="spacer" />
                <button className="icon-btn" disabled={i === 0} onClick={e => { e.stopPropagation(); move(i, -1) }}><ArrowUp size={14} /></button>
                <button className="icon-btn" disabled={i === sections.length - 1} onClick={e => { e.stopPropagation(); move(i, 1) }}><ArrowDown size={14} /></button>
                <button className="icon-btn" onClick={e => { e.stopPropagation(); setSections(sections.filter((_, j) => j !== i)); setActive(null) }}><Trash2 size={14} /></button>
              </div>
              {active === i && (
                <div className="stack" style={{ gap: 8, marginTop: 10 }}>
                  {s.type !== 'stats' && <label className="field">Heading<input value={s.heading ?? ''} onChange={e => upd(i, { heading: e.target.value })} /></label>}
                  {(s.type === 'hero' || s.type === 'text') && <label className="field">Text<textarea rows={3} value={s.sub ?? ''} onChange={e => upd(i, { sub: e.target.value })} /></label>}
                  {s.type === 'hero' && <label className="field">Button label<input value={s.cta ?? ''} onChange={e => upd(i, { cta: e.target.value })} /></label>}
                  {(s.type === 'hero' || s.type === 'text') && <button className="btn secondary sm" onClick={() => aiWrite(i)}><Sparkles size={14} /> Write with AI</button>}
                  {ITEM_FIELDS[s.type] && (s.items ?? []).map((it, j) => (
                    <div key={j} className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
                      {ITEM_FIELDS[s.type].map(f => <input key={f} placeholder={f} style={{ flex: 1 }} value={it[f] ?? ''}
                        onChange={e => upd(i, { items: (s.items ?? []).map((x, k) => k === j ? { ...x, [f]: e.target.value } : x) })} />)}
                      <button className="icon-btn" onClick={() => upd(i, { items: (s.items ?? []).filter((_, k) => k !== j) })}><Trash2 size={14} /></button>
                    </div>
                  ))}
                  {ITEM_FIELDS[s.type] && <button className="btn ghost sm" onClick={() => upd(i, { items: [...(s.items ?? []), {}] })}><Plus size={12} /> Add item</button>}
                  {s.type === 'doctors' && <div className="small muted">Shows active doctors from Settings → Doctors automatically.</div>}
                  {s.type === 'booking' && <div className="small muted">Bookings create patients and appointments in real time.</div>}
                </div>
              )}
            </div>
          ))}
          <div className="card card-pad">
            <div className="small bold muted" style={{ marginBottom: 8 }}>Add section</div>
            <div className="row" style={{ gap: 6 }}>{LIBRARY.map(l => <button key={l.type} className="btn secondary sm" onClick={() => { setSections([...sections, l.make()]); setActive(sections.length) }}><Plus size={12} />{l.label}</button>)}</div>
          </div>
        </div>
        <div className="preview-frame" style={{ position: 'sticky', top: 76 }}>
          <div className="browser-bar"><i /><i /><i /><div className="url">{(cfg['brand.domain'] ?? 'yourclinic.medflow.app')}/{cur.slug === 'home' ? '' : cur.slug}</div></div>
          <div style={{ maxHeight: 'calc(100vh - 160px)', overflow: 'auto' }}><SiteSections site={site} sections={sections} preview /></div>
        </div>
      </div>
    </>
  )
}
