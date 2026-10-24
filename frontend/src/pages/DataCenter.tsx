import { ChangeEvent, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Database, Download, FileSpreadsheet, FlaskConical, Pill, Receipt, Scissors, Stethoscope, Truck, Upload, Users } from 'lucide-react'
import * as XLSX from 'xlsx'
import { api, DataEntity, ImportResult } from '../api'
import { useApp } from '../app/context'
import { Empty, PageHead } from '../app/ui'

const ICONS: Record<string, JSX.Element> = {
  patients: <Users size={20} />, doctors: <Stethoscope size={20} />, services: <Receipt size={20} />,
  labTests: <FlaskConical size={20} />, inventory: <Pill size={20} />, suppliers: <Truck size={20} />, otProcedures: <Scissors size={20} />,
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

function autoMap(e: DataEntity, headers: string[]): Record<string, number> {
  const m: Record<string, number> = {}
  e.fields.forEach(f => {
    const names = [f.key, f.label, f.column, ...f.aliases].map(norm)
    const idx = headers.findIndex(h => names.includes(norm(h)))
    const fuzzy = idx >= 0 ? idx : headers.findIndex(h => names.some(n => n.length > 3 && (norm(h).includes(n) || n.includes(norm(h)) && norm(h).length > 3)))
    if (fuzzy >= 0 && !Object.values(m).includes(fuzzy)) m[f.key] = fuzzy
  })
  return m
}

function download(rows: Record<string, unknown>[], name: string, kind: 'xlsx' | 'csv', header?: string[]) {
  const ws = XLSX.utils.json_to_sheet(rows, header ? { header } : undefined)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Data')
  XLSX.writeFile(wb, `${name}.${kind}`, { bookType: kind })
}

export default function DataCenter() {
  const { toast, can } = useApp()
  const [entities, setEntities] = useState<DataEntity[]>([])
  const [sel, setSel] = useState<DataEntity | null>(null)
  const [file, setFile] = useState<string>('')
  const [headers, setHeaders] = useState<string[]>([])
  const [data, setData] = useState<string[][]>([])
  const [map, setMap] = useState<Record<string, number>>({})
  const [mode, setMode] = useState('UPSERT')
  const [check, setCheck] = useState<ImportResult | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.dataEntities().then(l => { setEntities(l); setSel(l[0] ?? null) }) }, [])
  const reset = () => { setFile(''); setHeaders([]); setData([]); setMap({}); setCheck(null); setResult(null) }
  useEffect(reset, [sel?.key])

  const canImport = !!sel && can(sel.module, 'edit')
  const mappedRows = useMemo(() => !sel ? [] : data.map(r => Object.fromEntries(sel.fields.filter(f => map[f.key] !== undefined).map(f => [f.key, String(r[map[f.key]] ?? '').trim()]))), [data, map, sel])
  const missingRequired = sel ? sel.fields.filter(f => f.required && map[f.key] === undefined) : []

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f || !sel) return
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: true })
      const ws = wb.Sheets[wb.SheetNames[0]]
      const all = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, dateNF: 'yyyy-mm-dd', defval: '' })
      const hdr = (all[0] ?? []).map(String)
      const body = all.slice(1).filter(r => r.some(c => String(c).trim() !== ''))
      if (!hdr.length || !body.length) return toast('The file has no data rows', true)
      setFile(f.name); setHeaders(hdr); setData(body.map(r => r.map(String))); setMap(autoMap(sel, hdr)); setCheck(null); setResult(null)
      toast(`Read ${body.length} rows from ${f.name}`)
    } catch { toast('Could not read the file. Use .xlsx, .xls or .csv', true) }
  }
  const validate = async () => {
    if (!sel) return
    setBusy(true)
    try { setCheck(await api.importData(sel.key, mappedRows, true, mode)) } catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  const run = async () => {
    if (!sel) return
    setBusy(true)
    try { const r = await api.importData(sel.key, mappedRows, false, mode); setResult(r); toast(`Imported: ${r.inserted} added, ${r.updated} updated`) }
    catch (e) { toast((e as Error).message, true) } finally { setBusy(false) }
  }
  const template = () => {
    if (!sel) return
    download([Object.fromEntries(sel.fields.map(f => [f.label, f.example]))], `${sel.key}_template`, 'xlsx', sel.fields.map(f => f.label))
  }
  const exportAll = async (kind: 'xlsx' | 'csv') => {
    if (!sel) return
    const rows = await api.exportData(sel.key)
    download(rows.map(r => Object.fromEntries(sel.fields.map(f => [f.label, r[f.key] ?? '']))), `${sel.key}_${new Date().toISOString().slice(0, 10)}`, kind, sel.fields.map(f => f.label))
    toast(`Exported ${rows.length} ${sel.label.toLowerCase()}`)
  }
  const errorReport = (r: ImportResult) => {
    download(r.errors.map(e => ({ Row: e.row, Field: e.field ?? '', Problem: e.message, ...Object.fromEntries(headers.map((h, i) => [h, data[e.row - 2]?.[i] ?? ''])) })), `${sel?.key}_import_errors`, 'xlsx')
  }

  return (
    <>
      <PageHead title="Import & export" sub="Move patients, price lists, lab catalog, inventory, suppliers and OT procedures in and out — from Excel, CSV or another system" />
      <div className="builder" style={{ ['--cols' as string]: '300px minmax(0, 1fr)' }}>
        <div className="stack" style={{ gap: 10 }}>
          {entities.map(e => (
            <button key={e.key} className="card card-pad row" onClick={() => setSel(e)}
              style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit', outline: sel?.key === e.key ? '2px solid var(--primary)' : 'none' }}>
              <div className="stat-icon">{ICONS[e.key] ?? <Database size={20} />}</div>
              <div><b>{e.label}</b><div className="small muted">{e.fields.length} fields · key: {e.keyField}</div></div>
            </button>
          ))}
          {entities.length === 0 && <Empty text="Your role has no data you can import or export." />}
        </div>
        {sel && (
          <div className="stack">
            <div className="card card-pad stack" style={{ gap: 10 }}>
              <div className="row"><h3 style={{ fontSize: 18 }}>{sel.label}</h3><span className="spacer" />
                <button className="btn secondary sm" onClick={() => exportAll('xlsx')}><Download size={14} /> Export Excel</button>
                <button className="btn secondary sm" onClick={() => exportAll('csv')}><Download size={14} /> Export CSV</button></div>
              <div className="small muted">{sel.description}</div>
              <div className="row" style={{ gap: 6 }}>{sel.fields.map(f => <span key={f.key} className={'badge ' + (f.required ? 'primary' : '')}>{f.label}{f.required ? ' *' : ''}</span>)}</div>
            </div>

            {canImport ? (
              <div className="card">
                <div className="card-head"><h3><Upload size={16} style={{ verticalAlign: -3 }} /> Import</h3><button className="btn ghost sm" onClick={template}><FileSpreadsheet size={14} /> Download template</button></div>
                <div className="card-pad stack">
                  <label className="card card-pad" style={{ borderStyle: 'dashed', textAlign: 'center', cursor: 'pointer', background: 'var(--surface-2)' }}>
                    <input type="file" accept=".xlsx,.xls,.csv" onChange={onFile} style={{ display: 'none' }} />
                    <Upload size={26} className="muted" /><div className="bold" style={{ marginTop: 6 }}>{file ? `${file} · ${data.length} rows — choose another file` : 'Choose an Excel or CSV file'}</div>
                    <div className="small muted">First row must contain column headings. Exports from other software work — we match columns automatically.</div>
                  </label>

                  {headers.length > 0 && (
                    <>
                      <div className="small bold muted">1 · Match your columns</div>
                      <div className="tbl-wrap"><table className="tbl">
                        <thead><tr><th>MedFlow field</th><th>Column in your file</th><th>Sample</th></tr></thead>
                        <tbody>{sel.fields.map(f => (
                          <tr key={f.key}>
                            <td><b>{f.label}</b>{f.required && <span style={{ color: 'var(--bad)' }}> *</span>}<div className="small muted">{f.type}{f.type === 'date' ? ' · DD/MM/YYYY, YYYY-MM-DD or MM/YYYY' : ''}</div></td>
                            <td><select value={map[f.key] ?? ''} onChange={e => setMap(m => { const n = { ...m }; if (e.target.value === '') delete n[f.key]; else n[f.key] = Number(e.target.value); return n })}>
                              <option value="">— don't import —</option>{headers.map((h, i) => <option key={i} value={i}>{h}</option>)}</select></td>
                            <td className="small muted">{map[f.key] !== undefined ? data.slice(0, 3).map(r => r[map[f.key]]).filter(Boolean).join(' · ') : ''}</td>
                          </tr>))}
                        </tbody></table></div>
                      {missingRequired.length > 0 && <div className="alert bad">Map the required fields: {missingRequired.map(f => f.label).join(', ')}</div>}

                      <div className="small bold muted">2 · Choose how to import</div>
                      <div className="seg" style={{ alignSelf: 'flex-start' }}>
                        <button className={mode === 'UPSERT' ? 'active' : ''} onClick={() => { setMode('UPSERT'); setCheck(null) }}>Add new &amp; update existing</button>
                        <button className={mode === 'INSERT' ? 'active' : ''} onClick={() => { setMode('INSERT'); setCheck(null) }}>Add new only</button>
                      </div>

                      <div className="small bold muted">3 · Check, then import</div>
                      <div className="row">
                        <button className="btn secondary" disabled={busy || missingRequired.length > 0} onClick={validate}><CheckCircle2 size={16} /> Check {data.length} rows</button>
                        <button className="btn" disabled={busy || !check || check.inserted + check.updated === 0} onClick={run}><Upload size={16} /> Import {check ? check.inserted + check.updated : ''} rows</button>
                      </div>
                      {[check, result].filter(Boolean).map(r => r && (
                        <div key={r.dryRun ? 'check' : 'result'} className={'alert ' + (r.errors.length ? 'warn' : 'info')} style={{ flexDirection: 'column' }}>
                          <div><b>{r.dryRun ? 'Check result' : 'Import complete'}:</b> {r.inserted} {r.dryRun ? 'to add' : 'added'} · {r.updated} {r.dryRun ? 'to update' : 'updated'} · {r.skipped} skipped</div>
                          {r.errors.length > 0 && (
                            <>
                              <div className="tbl-wrap" style={{ maxHeight: 220, width: '100%', background: 'var(--surface)', borderRadius: 8 }}><table className="tbl">
                                <thead><tr><th>Row</th><th>Field</th><th>Problem</th></tr></thead>
                                <tbody>{r.errors.slice(0, 100).map((e, i) => <tr key={i}><td className="mono">{e.row}</td><td>{e.field}</td><td>{e.message}</td></tr>)}</tbody></table></div>
                              <button className="btn secondary sm" onClick={() => errorReport(r)}><Download size={14} /> Download error report</button>
                            </>
                          )}
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>
            ) : <div className="alert info">Your role can export {sel.label.toLowerCase()} but not import. Ask an administrator for edit access.</div>}
          </div>
        )}
      </div>
    </>
  )
}
