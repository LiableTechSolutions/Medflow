import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Building2, Mail, Phone } from 'lucide-react'
import { api, Lead } from '../../api'
import { useApp } from '../../app/context'
import { fmtDate, Modal, PageHead } from '../../app/ui'
import { NewCustomerModal } from './shared'

const COLS: [string, string][] = [['NEW', 'New'], ['CONTACTED', 'Contacted'], ['DEMO', 'Demo scheduled'], ['WON', 'Won'], ['LOST', 'Lost']]
const SEGMENT_EDITION: Record<string, string> = {
  'Solo doctor': 'SOLO', 'Multi-specialty clinic': 'CLINIC', 'Hospital & chains': 'HOSPITAL', 'Diagnostic labs': 'LAB', Pharmacies: 'PHARMACY',
}
const EDITION_PLAN: Record<string, string> = { SOLO: 'SOLO', CLINIC: 'CLINIC', HOSPITAL: 'ENTERPRISE', LAB: 'DIAGNOSTICS', PHARMACY: 'SOLO' }

export default function Leads() {
  const nav = useNavigate()
  const { toast } = useApp()
  const [list, setList] = useState<Lead[]>([])
  const [open, setOpen] = useState<Lead | null>(null)
  const [convert, setConvert] = useState<Lead | null>(null)
  useEffect(() => { api.platform.leads().then(setList) }, [])
  const move = async (l: Lead, s: string) => { setList(await api.platform.leadStatus(l.id, s)); setOpen(null); toast(`Moved to ${s.toLowerCase()}`) }
  const edition = (l: Lead) => SEGMENT_EDITION[l.segment ?? ''] ?? 'CLINIC'

  return (
    <>
      <PageHead title="Sales leads" sub="Demo requests from the product website" />
      <div className="kanban" style={{ gridTemplateColumns: 'repeat(5, minmax(min(220px, 100%), 1fr))' }}>
        {COLS.map(([k, label]) => {
          const col = list.filter(l => l.status === k)
          return (
            <div className="kan-col" key={k}>
              <h4>{label}<span>{col.length}</span></h4>
              {col.map(l => (
                <div className="kan-card" key={l.id} onClick={() => setOpen(l)}>
                  <b>{l.organisation || l.fullName}</b>
                  <div className="small muted">{l.fullName} · {fmtDate(l.createdAt)}</div>
                  <div className="row" style={{ marginTop: 8, gap: 6 }}>{l.segment && <span className="badge">{l.segment}</span>}{l.size && <span className="badge">{l.size}</span>}</div>
                </div>
              ))}
            </div>
          )
        })}
      </div>
      {open && (
        <Modal title={open.organisation || open.fullName} onClose={() => setOpen(null)}
          footer={<>
            <select value={open.status} onChange={e => move(open, e.target.value)} style={{ marginRight: 'auto' }}>{COLS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            {open.status !== 'WON' && <button className="btn" onClick={() => { setConvert(open); setOpen(null) }}><Building2 size={16} /> Convert to customer</button>}
          </>}>
          <div className="stack" style={{ gap: 10 }}>
            <div className="row"><b>{open.fullName}</b>{open.segment && <span className="badge">{open.segment}</span>}{open.size && <span className="badge">{open.size}</span>}</div>
            <div className="row small"><Mail size={14} /> <a href={`mailto:${open.email}`}>{open.email}</a></div>
            {open.phone && <div className="row small"><Phone size={14} /> {open.phone}</div>}
            {open.message && <div className="card card-pad">{open.message}</div>}
            <div className="small muted">Received {fmtDate(open.createdAt)}</div>
          </div>
        </Modal>
      )}
      {convert && (
        <NewCustomerModal
          initial={{ name: convert.organisation || convert.fullName, adminName: convert.fullName, adminEmail: convert.email, edition: edition(convert), plan: EDITION_PLAN[edition(convert)], leadId: convert.id }}
          onClose={() => setConvert(null)}
          onCreated={id => { setConvert(null); nav('/platform/customers/' + id) }} />
      )}
    </>
  )
}
