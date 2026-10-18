import { OtCase, OtDetail, OtSettings } from '../api'
import { Cfg } from './context'
import { printDocument } from './print'
import { age, fmtDate, fmtTime } from './ui'

const dt = (s?: string) => (s ? `${fmtDate(s)} ${fmtTime(s)}` : '—')
const tm = (s?: string) => (s ? fmtTime(s) : '—')
const mins = (a?: string, b?: string) => (a && b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000) + ' min' : '—')

/** Same defaults as the server (OtSettings); used for template previews and until the hospital's set-up has loaded. */
export const DEFAULT_OT_SETTINGS: OtSettings = {
  checklist: [
    { phase: 'preop', title: 'Pre-operative (ward)', when: 'Before shifting to OT', items: [
      { key: 'consent', label: 'Surgical and anaesthesia consent signed', required: true },
      { key: 'fitness', label: 'Pre-anaesthetic check done / fit for surgery', required: false },
      { key: 'nbm', label: 'Nil by mouth confirmed', required: false },
      { key: 'siteMarked', label: 'Operative site marked', required: false },
      { key: 'bloodArranged', label: 'Blood arranged (if needed)', required: false }] },
    { phase: 'signIn', title: 'Sign in', when: 'Before induction of anaesthesia', items: [
      { key: 'si_identity', label: 'Patient identity, site, procedure and consent confirmed', required: true },
      { key: 'si_site', label: 'Site marked / not applicable', required: true },
      { key: 'si_machine', label: 'Anaesthesia machine and medication check complete', required: true },
      { key: 'si_oximeter', label: 'Pulse oximeter on patient and functioning', required: true },
      { key: 'si_allergy', label: 'Known allergy checked', required: true },
      { key: 'si_airway', label: 'Difficult airway / aspiration risk assessed', required: true },
      { key: 'si_blood', label: 'Risk of >500 ml blood loss assessed', required: true }] },
    { phase: 'timeOut', title: 'Time out', when: 'Before skin incision', items: [
      { key: 'to_team', label: 'All team members introduced by name and role', required: true },
      { key: 'to_confirm', label: 'Patient, site and procedure confirmed by surgeon, anaesthetist and nurse', required: true },
      { key: 'to_antibiotic', label: 'Antibiotic prophylaxis given within the last 60 minutes', required: true },
      { key: 'to_critical', label: 'Anticipated critical events reviewed', required: true },
      { key: 'to_imaging', label: 'Essential imaging displayed', required: true }] },
    { phase: 'signOut', title: 'Sign out', when: 'Before the patient leaves the theatre', items: [
      { key: 'so_name', label: 'Name of the procedure recorded', required: true },
      { key: 'so_counts', label: 'Instrument, sponge and needle counts correct', required: true },
      { key: 'so_specimen', label: 'Specimen labelled (including patient name)', required: true },
      { key: 'so_equipment', label: 'Equipment problems addressed', required: true },
      { key: 'so_recovery', label: 'Key concerns for recovery and management reviewed', required: true }] },
  ],
  anaesthesiaTypes: ['GA', 'SPINAL', 'REGIONAL', 'LOCAL', 'SEDATION'],
  theatreTypes: ['MAJOR', 'MINOR', 'DAYCARE', 'EMERGENCY'],
  consentEn: 'I, the undersigned, give my consent for the following procedure to be performed on me / my ward {patient} ({uhid}): {procedure}{diagnosis}.\n\n'
    + 'The procedure will be performed by {surgeon} and team, under {anaesthesia} anaesthesia{anaesthetist}.\n\n'
    + 'The nature of the procedure, its expected benefits, the risks (including bleeding, infection, reaction to anaesthesia and, rarely, the need for further surgery), '
    + 'the alternatives and the likely outcome of not having it have been explained to me in a language I understand. I have had the opportunity to ask questions and my questions have been answered.\n\n'
    + 'I consent to any additional or different procedure that the doctors consider necessary in an emergency during the operation, to the administration of anaesthesia, '
    + 'and to blood transfusion if required. I understand that no guarantee has been given about the result.',
  consentHi: '',
  noteFields: [
    { key: 'postOpDiagnosis', label: 'Post-operative diagnosis', type: 'text', visible: true, builtin: true },
    { key: 'findings', label: 'Findings', type: 'textarea', visible: true, builtin: true },
    { key: 'procedureNotes', label: 'Procedure notes', type: 'textarea', visible: true, builtin: true },
    { key: 'implants', label: 'Implants', type: 'text', visible: true, builtin: true },
    { key: 'bloodLossMl', label: 'Blood loss (ml)', type: 'number', visible: true, builtin: true },
    { key: 'complications', label: 'Complications', type: 'text', visible: true, builtin: true },
    { key: 'postOpOrders', label: 'Post-operative orders', type: 'textarea', visible: true, builtin: true },
  ],
  casePrefix: 'OT-', caseDigits: 5,
}

/** Placeholders hospitals can use in their consent wording. */
export const CONSENT_PLACEHOLDERS: [string, string][] = [
  ['{patient}', 'Patient name'], ['{uhid}', 'UHID'], ['{age}', 'Age and sex'], ['{procedure}', 'Procedure'], ['{diagnosis}', '“ for <pre-op diagnosis>”'],
  ['{surgeon}', 'Surgeon'], ['{anaesthesia}', 'Anaesthesia type'], ['{anaesthetist}', '“ given by <anaesthetist>”'], ['{date}', 'Planned date and time'],
  ['{hospital}', 'Hospital name'],
]

export function fillConsent(text: string, c: OtCase, hospital = '', hindi = false) {
  const v: Record<string, string> = {
    patient: c.patientName, uhid: c.uhid, age: `${age(c.dob)} ${c.gender ?? ''}`.trim(), procedure: c.procedureName,
    diagnosis: c.preOpDiagnosis ? (hindi ? ` (${c.preOpDiagnosis} के लिए)` : ` for ${c.preOpDiagnosis}`) : '',
    surgeon: c.surgeonName, anaesthesia: c.anaesthesia ?? '________',
    anaesthetist: c.anaesthetistName ? (hindi ? ` (${c.anaesthetistName} द्वारा)` : `, given by ${c.anaesthetistName}`) : '',
    date: dt(c.scheduledAt), hospital,
  }
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m))
}

const tick = (v?: boolean) => (v ? '☑' : '☐')
const custom = (c: OtCase): Record<string, unknown> => { try { return c.customFields ? JSON.parse(c.customFields) : {} } catch { return {} } }

export function OtNotesBody({ d, s = DEFAULT_OT_SETTINGS }: { d: OtDetail; s?: OtSettings }) {
  const c = d.case
  const values: Record<string, unknown> = { ...custom(c), ...c }
  const fields = s.noteFields.filter(f => f.visible)
  const show = (f: typeof fields[number]) => {
    const v = values[f.key]
    if (v === undefined || v === null || v === '') return null
    if (f.type === 'yesno') return v === true || v === 'true' ? 'Yes' : 'No'
    if (f.key === 'bloodLossMl') return `${v} ml`
    return String(v)
  }
  const long = fields.filter(f => f.type === 'textarea' && show(f))
  const short = fields.filter(f => f.type !== 'textarea' && show(f))
  return (
    <>
      <div className="meta">
        <div><b>{c.patientName}</b> ({c.uhid})</div><div className="r">Case <b>{c.caseNo}</b>{c.admNo ? ` · ${c.admNo}` : ''}</div>
        <div>{age(c.dob)} {c.gender}{c.bloodGroup ? ` · ${c.bloodGroup}` : ''}</div><div className="r">{c.theatreName} · {fmtDate(c.scheduledAt)}</div>
        <div>Surgeon: {c.surgeonName}{c.assistantName ? ` · Assistant: ${c.assistantName}` : ''}</div>
        <div className="r">Anaesthesia: {c.anaesthesia ?? '—'}{c.anaesthetistName ? ` (${c.anaesthetistName})` : ''}</div>
        {c.allergies && <div style={{ gridColumn: '1 / -1' }}><b>Allergies:</b> {c.allergies}</div>}
      </div>
      <div className="sec">Procedure</div>
      <div><b>{c.procedureName}</b>{c.priority === 'EMERGENCY' ? ' · EMERGENCY' : ''}</div>
      <div><b>Pre-operative diagnosis:</b> {c.preOpDiagnosis ?? '—'}</div>
      {c.team && <div><b>OT team:</b> {c.team}</div>}
      <table style={{ marginTop: 6 }}><thead><tr><th>Into OT</th><th>Incision</th><th>Closure</th><th>Out of OT</th><th>Surgery time</th></tr></thead>
        <tbody><tr><td>{tm(c.wheelInAt)}</td><td>{tm(c.startAt)}</td><td>{tm(c.endAt)}</td><td>{tm(c.wheelOutAt)}</td><td>{mins(c.startAt, c.endAt)}</td></tr></tbody></table>
      {short.length > 0 && <div className="row-2">{short.map(f => <div key={f.key}><b>{f.label}:</b> {show(f)}</div>)}</div>}
      {long.map(f => <div key={f.key}><div className="sec">{f.label}</div><div className="pre">{show(f)}</div></div>)}
      {d.consumables.length > 0 && <div style={{ marginTop: 4 }}><b>Consumables used:</b> {d.consumables.map(x => `${x.name} × ${x.qty}`).join(', ')}</div>}
      <div className="sec">Surgical safety checklist</div>
      <table><tbody>{s.checklist.map(g => (
        <tr key={g.phase}><td style={{ width: '22%' }}><b>{g.title}</b><div style={{ fontSize: '.8em' }}>{g.when}</div></td>
          <td>{g.items.map(i => <div key={i.key}>{tick(d.checklist[i.key] || d.checklist[g.phase])} {i.label}</div>)}</td></tr>
      ))}</tbody></table>
    </>
  )
}

export function OtConsentBody({ c, s = DEFAULT_OT_SETTINGS, lang = 'en', hospital = '' }: { c: OtCase; s?: OtSettings; lang?: 'en' | 'hi'; hospital?: string }) {
  const hindi = lang === 'hi' && !!s.consentHi
  const text = fillConsent(hindi ? s.consentHi : s.consentEn, c, hospital, hindi)
  return (
    <>
      <div className="meta">
        <div><b>{c.patientName}</b> ({c.uhid})</div><div className="r">Case <b>{c.caseNo}</b></div>
        <div>{age(c.dob)} {c.gender}</div><div className="r">{hindi ? 'नियोजित' : 'Planned'}: {dt(c.scheduledAt)}</div>
      </div>
      {text.split(/\n\s*\n/).map((para, i) => <p key={i}>{para}</p>)}
      <table style={{ marginTop: 18 }}><tbody>
        <tr><td style={{ height: 48, width: '50%' }}>{hindi ? 'मरीज़ / अभिभावक के हस्ताक्षर' : 'Patient / guardian signature'}</td><td>{hindi ? 'नाम और संबंध' : 'Name and relation'}</td></tr>
        <tr><td style={{ height: 48 }}>{hindi ? 'गवाह के हस्ताक्षर और नाम' : 'Witness signature and name'}</td><td>{hindi ? 'तारीख़ और समय' : 'Date and time'}</td></tr>
        <tr><td style={{ height: 48 }}>{hindi ? 'सर्जन' : 'Surgeon'}: {c.surgeonName}</td><td>{hindi ? 'दुभाषिया (यदि हो)' : 'Interpreter (if used)'}</td></tr>
      </tbody></table>
    </>
  )
}

export function OtListBody({ cases, date }: { cases: OtCase[]; date: string }) {
  return (
    <>
      <div className="meta"><div><b>OT list</b> · {fmtDate(date)}</div><div className="r">{cases.length} case{cases.length === 1 ? '' : 's'}</div></div>
      <table><thead><tr><th>Time</th><th>Theatre</th><th>Case</th><th>Patient</th><th>Procedure</th><th>Surgeon</th><th>Anaesthesia</th><th>Status</th></tr></thead>
        <tbody>{cases.map(c => (
          <tr key={c.id}><td>{fmtTime(c.scheduledAt)}</td><td>{c.theatreName}</td><td>{c.caseNo}{c.priority === 'EMERGENCY' ? ' (E)' : ''}</td>
            <td>{c.patientName}<div style={{ fontSize: '.8em' }}>{c.uhid} · {age(c.dob)} {c.gender}{c.allergies ? ` · Allergy: ${c.allergies}` : ''}</div></td>
            <td>{c.procedureName}</td><td>{c.surgeonName}</td><td>{c.anaesthesia ?? ''}{c.anaesthetistName ? ` · ${c.anaesthetistName}` : ''}</td>
            <td>{c.status.replace('_', ' ').toLowerCase()}</td></tr>
        ))}</tbody></table>
    </>
  )
}

export const printOt = {
  notes: (cfg: Cfg, d: OtDetail, s?: OtSettings) => printDocument(cfg, 'otnotes', 'Operation notes', <OtNotesBody d={d} s={s} />),
  consent: (cfg: Cfg, c: OtCase, s?: OtSettings, lang: 'en' | 'hi' = 'en') =>
    printDocument(cfg, 'otconsent', lang === 'hi' ? 'सर्जरी के लिए सहमति पत्र' : 'Consent for surgery', <OtConsentBody c={c} s={s} lang={lang} hospital={cfg['brand.name'] ?? ''} />),
  list: (cfg: Cfg, cases: OtCase[], date: string) => printDocument(cfg, 'otlist', 'Operation theatre list', <OtListBody cases={cases} date={date} />),
}

const now = Date.now()
export const OT_SAMPLE: OtDetail = {
  case: {
    id: 1, caseNo: 'OT-00012', patientId: 1, patientName: 'Ananya Desai', uhid: 'UH000001', gender: 'F', dob: '1990-04-12', allergies: 'Penicillin', bloodGroup: 'B+',
    admissionId: 1, admNo: 'ADM-00042', theatreId: 1, theatreName: 'OT 1 (Major)', procedureName: 'Laparoscopic cholecystectomy', surgeonId: 1, surgeonName: 'Dr. Rahul Menon',
    assistantName: 'Dr. Meera Iyer', anaesthetistName: 'Dr. Kavita Rao', team: 'Sr. Anita (scrub), Br. Joseph (circulating)', anaesthesia: 'GA', priority: 'ELECTIVE',
    scheduledAt: new Date(now - 4 * 3600000).toISOString(), durationMin: 90, status: 'DONE', preOpDiagnosis: 'Symptomatic cholelithiasis',
    postOpDiagnosis: 'Chronic calculous cholecystitis', wheelInAt: new Date(now - 4 * 3600000).toISOString(), startAt: new Date(now - 3.7 * 3600000).toISOString(),
    endAt: new Date(now - 2.6 * 3600000).toISOString(), wheelOutAt: new Date(now - 2.4 * 3600000).toISOString(),
    findings: 'Distended gall bladder with multiple calculi; no adhesions.', procedureNotes: 'Four-port technique. Calot\'s triangle dissected, critical view of safety obtained. Cystic duct and artery clipped and divided. GB removed in endobag.',
    implants: 'None', bloodLossMl: 30, complications: 'None', postOpOrders: 'NBM for 6 hours, then clear liquids. IV fluids. Inj. Paracetamol 1 g 8-hourly. Ambulate this evening.',
    billed: true, createdAt: new Date().toISOString(),
  },
  checklist: Object.fromEntries(DEFAULT_OT_SETTINGS.checklist.flatMap(g => g.items.map(i => [i.key, true]))),
  consumables: [{ id: 1, name: 'Laparoscopic clip applicator cartridge', qty: 1, rate: 1450, amount: 1450, at: new Date().toISOString() }],
  charges: [],
}
