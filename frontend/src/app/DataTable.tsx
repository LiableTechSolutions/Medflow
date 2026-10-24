import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Bookmark, ChevronLeft, ChevronRight, Columns3, Download, Filter, Search, X } from 'lucide-react'
import * as XLSX from 'xlsx'
import { Empty, fmtDate, money } from './ui'

export type ColType = 'text' | 'number' | 'money' | 'date' | 'enum'

export type Column<T> = {
  key: string
  label: string
  type?: ColType
  /** Raw value used for search, filter, sort and export. Defaults to row[key]. */
  value?: (row: T) => unknown
  /** Cell rendering; defaults to a formatted value. */
  render?: (row: T) => ReactNode
  align?: 'left' | 'right'
  hidden?: boolean
  filterable?: boolean
  width?: number | string
}

type FilterValue = { text?: string; values?: string[]; min?: string; max?: string }
type ViewState = { q: string; filters: Record<string, FilterValue>; sort: { key: string; dir: 1 | -1 } | null; hidden: string[] }

function rawValue<T>(c: Column<T>, row: T): unknown {
  return c.value ? c.value(row) : (row as Record<string, unknown>)[c.key]
}

function display<T>(c: Column<T>, row: T): string {
  const v = rawValue(c, row)
  if (v === null || v === undefined || v === '') return ''
  if (c.type === 'money') return money(Number(v))
  if (c.type === 'date') return fmtDate(String(v))
  return String(v)
}

function load(key?: string): Partial<ViewState> & { saved?: Record<string, ViewState> } {
  if (!key) return {}
  try { return JSON.parse(localStorage.getItem('medflow.table.' + key) ?? '{}') } catch { return {} }
}
function store(key: string | undefined, v: object) {
  if (!key) return
  try { localStorage.setItem('medflow.table.' + key, JSON.stringify(v)) } catch { /* storage unavailable */ }
}

/**
 * Data grid used across the app: global search, per-column filters (text / pick list / ranges), sorting,
 * column chooser, saved views, paging and CSV / Excel export of exactly what is on screen.
 */
export function DataTable<T>({ rows, columns, rowKey, onRowClick, storageKey, title, actions, toolbar, emptyText = 'No records found.',
  pageSize: initialPageSize = 25, exportName, rowStyle, onSearch }: {
  rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string | number; onRowClick?: (row: T) => void; storageKey?: string
  title?: ReactNode; actions?: ReactNode; toolbar?: ReactNode; emptyText?: string; pageSize?: number; exportName?: string
  rowStyle?: (row: T) => React.CSSProperties | undefined
  /** Called (after a short pause) with the search text, so a page that loads only recent rows can fetch older matches. */
  onSearch?: (q: string) => void
}) {
  const saved = useMemo(() => load(storageKey), [storageKey])
  const [q, setQ] = useState(saved.q ?? '')
  const [filters, setFilters] = useState<Record<string, FilterValue>>(saved.filters ?? {})
  const [sort, setSort] = useState<ViewState['sort']>(saved.sort ?? null)
  const [hidden, setHidden] = useState<string[]>(saved.hidden ?? columns.filter(c => c.hidden).map(c => c.key))
  const [views, setViews] = useState<Record<string, ViewState>>(saved.saved ?? {})
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(initialPageSize)
  const [panel, setPanel] = useState<'filters' | 'columns' | 'views' | 'export' | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => { store(storageKey, { q, filters, sort, hidden, saved: views }) }, [q, filters, sort, hidden, views, storageKey])
  useEffect(() => { setPage(0) }, [q, filters, sort, rows.length])
  useEffect(() => {
    if (!onSearch) return
    const t = setTimeout(() => onSearch(q.trim()), 300)
    return () => clearTimeout(t)
  }, [q]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setPanel(null) }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setPanel(null) }
    document.addEventListener('mousedown', h)
    document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [])

  const visible = columns.filter(c => !hidden.includes(c.key))
  const enumOptions = useMemo(() => {
    const m: Record<string, string[]> = {}
    columns.filter(c => c.type === 'enum').forEach(c => {
      m[c.key] = [...new Set(rows.map(r => String(rawValue(c, r) ?? '')).filter(Boolean))].sort()
    })
    return m
  }, [rows, columns])

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase()
    let out = rows.filter(r => {
      if (term && !columns.some(c => display(c, r).toLowerCase().includes(term) || String(rawValue(c, r) ?? '').toLowerCase().includes(term))) return false
      for (const [k, f] of Object.entries(filters)) {
        const c = columns.find(x => x.key === k)
        if (!c) continue
        const v = rawValue(c, r)
        if (f.text && !String(v ?? '').toLowerCase().includes(f.text.toLowerCase()) && !display(c, r).toLowerCase().includes(f.text.toLowerCase())) return false
        if (f.values?.length && !f.values.includes(String(v ?? ''))) return false
        if (c.type === 'number' || c.type === 'money') {
          const n = Number(v ?? NaN)
          if (f.min !== undefined && f.min !== '' && !(n >= Number(f.min))) return false
          if (f.max !== undefined && f.max !== '' && !(n <= Number(f.max))) return false
        }
        if (c.type === 'date') {
          const d = v ? String(v).slice(0, 10) : ''
          if (f.min && (!d || d < f.min)) return false
          if (f.max && (!d || d > f.max)) return false
        }
      }
      return true
    })
    if (sort) {
      const c = columns.find(x => x.key === sort.key)
      if (c) {
        out = [...out].sort((a, b) => {
          const va = rawValue(c, a), vb = rawValue(c, b)
          if (va === vb) return 0
          if (va === null || va === undefined || va === '') return 1
          if (vb === null || vb === undefined || vb === '') return -1
          const num = c.type === 'number' || c.type === 'money'
          return (num ? Number(va) - Number(vb) : String(va).localeCompare(String(vb), undefined, { numeric: true })) * sort.dir
        })
      }
    }
    return out
  }, [rows, columns, q, filters, sort])

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const shown = filtered.slice(page * pageSize, page * pageSize + pageSize)
  const activeFilters = Object.entries(filters).filter(([, f]) => f.text || f.values?.length || f.min || f.max)
  const setFilter = (k: string, patch: FilterValue) => setFilters(fs => ({ ...fs, [k]: { ...fs[k], ...patch } }))
  const clearFilter = (k: string) => setFilters(fs => { const n = { ...fs }; delete n[k]; return n })
  const toggleSort = (k: string) => setSort(s => !s || s.key !== k ? { key: k, dir: 1 } : s.dir === 1 ? { key: k, dir: -1 } : null)

  const exportRows = () => filtered.map(r => Object.fromEntries(visible.map(c => {
    const v = rawValue(c, r)
    return [c.label, c.type === 'number' || c.type === 'money' ? (v === null || v === undefined || v === '' ? '' : Number(v)) : display(c, r)]
  })))
  const doExport = (kind: 'csv' | 'xlsx') => {
    const ws = XLSX.utils.json_to_sheet(exportRows())
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Data')
    XLSX.writeFile(wb, `${exportName ?? storageKey ?? 'export'}_${new Date().toISOString().slice(0, 10)}.${kind}`, { bookType: kind })
    setPanel(null)
  }
  const saveView = () => {
    const name = prompt('Name this view (e.g. "Low stock tablets")')
    if (!name) return
    setViews(v => ({ ...v, [name]: { q, filters, sort, hidden } }))
  }
  const applyView = (v: ViewState) => { setQ(v.q); setFilters(v.filters); setSort(v.sort); setHidden(v.hidden); setPanel(null) }

  return (
    <div className="card dt" ref={ref}>
      {(title || actions) && <div className="card-head"><h3>{title}</h3><div className="row">{actions}</div></div>}
      <div className="dt-toolbar">
        <div className="search" style={{ maxWidth: 320, flex: 1 }}><Search size={16} /><input placeholder="Search all columns…" value={q} onChange={e => setQ(e.target.value)} />
          {q && <button className="icon-btn dt-clear" onClick={() => setQ('')}><X size={14} /></button>}</div>
        {toolbar}
        <span className="spacer" />
        <div className="dt-tools">
          <button className={'btn secondary sm' + (activeFilters.length ? ' dt-on' : '')} onClick={() => setPanel(panel === 'filters' ? null : 'filters')}><Filter size={14} /> Filters{activeFilters.length ? ` (${activeFilters.length})` : ''}</button>
          <button className="btn secondary sm" onClick={() => setPanel(panel === 'columns' ? null : 'columns')}><Columns3 size={14} /> Columns</button>
          {storageKey && <button className="btn secondary sm" onClick={() => setPanel(panel === 'views' ? null : 'views')}><Bookmark size={14} /> Views</button>}
          <button className="btn secondary sm" onClick={() => setPanel(panel === 'export' ? null : 'export')}><Download size={14} /> Export</button>
          {panel === 'columns' && (
            <div className="dt-panel" style={{ width: 240 }}>
              <b>Show columns</b>
              {columns.map(c => (
                <label key={c.key} className="row small" style={{ gap: 8 }}><input type="checkbox" checked={!hidden.includes(c.key)}
                  onChange={e => setHidden(h => e.target.checked ? h.filter(x => x !== c.key) : [...h, c.key])} />{c.label}</label>
              ))}
              <button className="btn ghost sm" onClick={() => setHidden(columns.filter(c => c.hidden).map(c => c.key))}>Reset</button>
            </div>
          )}
          {panel === 'views' && (
            <div className="dt-panel" style={{ width: 260 }}>
              <b>Saved views</b>
              {Object.keys(views).length === 0 && <span className="small muted">Save your current search, filters, sort and columns to reuse them.</span>}
              {Object.entries(views).map(([name, v]) => (
                <div key={name} className="row"><button className="btn ghost sm" style={{ flex: 1, justifyContent: 'flex-start' }} onClick={() => applyView(v)}>{name}</button>
                  <button className="icon-btn" onClick={() => setViews(vs => { const n = { ...vs }; delete n[name]; return n })}><X size={14} /></button></div>
              ))}
              <button className="btn sm" onClick={saveView}>Save current view</button>
            </div>
          )}
          {panel === 'export' && (
            <div className="dt-panel" style={{ width: 240 }}>
              <b>Export {filtered.length} rows</b>
              <span className="small muted">Exports the filtered rows and visible columns.</span>
              <button className="btn secondary sm" onClick={() => doExport('xlsx')}>Excel (.xlsx)</button>
              <button className="btn secondary sm" onClick={() => doExport('csv')}>CSV (.csv)</button>
            </div>
          )}
        </div>
      </div>
      {panel === 'filters' && (
        <div className="dt-filter-card">
          <div className="row"><b>Filter by column</b><span className="spacer" />{activeFilters.length > 0 && <button className="btn ghost sm" onClick={() => setFilters({})}>Clear all</button>}<button className="icon-btn" title="Close filters" onClick={() => setPanel(null)}><X size={16} /></button></div>
          <div className="dt-filter-list">
            {columns.filter(c => c.filterable !== false).map(c => {
              const f = filters[c.key] ?? {}
              return (
                <div key={c.key} className="dt-filter">
                  <div className="small bold muted">{c.label}</div>
                  {c.type === 'enum' ? (
                    <div className="row" style={{ gap: 4 }}>{(enumOptions[c.key] ?? []).map(o => {
                      const on = f.values?.includes(o)
                      return <button key={o} className={'chip' + (on ? ' on' : '')} onClick={() => setFilter(c.key, { values: on ? f.values!.filter(x => x !== o) : [...(f.values ?? []), o] })}>{o.replace(/_/g, ' ').toLowerCase()}</button>
                    })}</div>
                  ) : c.type === 'number' || c.type === 'money' ? (
                    <div className="row" style={{ flexWrap: 'nowrap' }}><input type="number" placeholder="Min" value={f.min ?? ''} onChange={e => setFilter(c.key, { min: e.target.value })} />
                      <span className="muted">–</span><input type="number" placeholder="Max" value={f.max ?? ''} onChange={e => setFilter(c.key, { max: e.target.value })} /></div>
                  ) : c.type === 'date' ? (
                    <div className="row" style={{ flexWrap: 'nowrap' }}><input type="date" value={f.min ?? ''} onChange={e => setFilter(c.key, { min: e.target.value })} />
                      <span className="muted">–</span><input type="date" value={f.max ?? ''} onChange={e => setFilter(c.key, { max: e.target.value })} /></div>
                  ) : (
                    <input placeholder="Contains…" value={f.text ?? ''} onChange={e => setFilter(c.key, { text: e.target.value })} />
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
      {activeFilters.length > 0 && (
        <div className="dt-chips">
          {activeFilters.map(([k, f]) => {
            const c = columns.find(x => x.key === k)
            const label = f.values?.length ? f.values.join(', ') : f.text ? `“${f.text}”` : `${f.min || '…'} – ${f.max || '…'}`
            return <span key={k} className="chip on">{c?.label}: {label.replace(/_/g, ' ').toLowerCase()}<button onClick={() => clearFilter(k)}><X size={12} /></button></span>
          })}
          <button className="btn ghost sm" onClick={() => setFilters({})}>Clear all</button>
        </div>
      )}
      <div className="tbl-wrap">
        <table className="tbl dt-table">
          <thead><tr>{visible.map(c => {
            const s = sort?.key === c.key ? sort.dir : 0
            const right = c.align === 'right' || c.type === 'money' || c.type === 'number'
            return (
              <th key={c.key} className={right ? 'right' : ''} style={{ width: c.width, cursor: 'pointer' }} onClick={() => toggleSort(c.key)}>
                <span className="dt-th">{c.label}{s === 1 ? <ArrowUp size={12} /> : s === -1 ? <ArrowDown size={12} /> : <ArrowUpDown size={12} className="dt-sort-hint" />}</span>
              </th>
            )
          })}</tr></thead>
          <tbody>{shown.map(r => (
            <tr key={rowKey(r)} className={onRowClick ? 'click' : ''} onClick={() => onRowClick?.(r)} style={rowStyle?.(r)}>
              {visible.map(c => {
                const right = c.align === 'right' || c.type === 'money' || c.type === 'number'
                return <td key={c.key} className={(right ? 'right mono' : '') + (c.type === 'money' ? ' bold' : '')}>{c.render ? c.render(r) : display(c, r) || <span className="muted">—</span>}</td>
              })}
            </tr>
          ))}</tbody>
        </table>
        {filtered.length === 0 && <Empty text={rows.length ? 'No rows match your search or filters.' : emptyText} />}
      </div>
      <div className="dt-foot">
        <span className="small muted">{filtered.length === rows.length ? `${rows.length} records` : `${filtered.length} of ${rows.length} records`}</span>
        <span className="spacer" />
        <select value={pageSize} onChange={e => setPageSize(Number(e.target.value))} className="small">{[10, 25, 50, 100, 500].map(n => <option key={n} value={n}>{n} / page</option>)}</select>
        <button className="icon-btn" disabled={page === 0} onClick={() => setPage(p => p - 1)}><ChevronLeft size={16} /></button>
        <span className="small">Page {page + 1} of {pages}</span>
        <button className="icon-btn" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)}><ChevronRight size={16} /></button>
      </div>
    </div>
  )
}
