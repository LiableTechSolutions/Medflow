import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Search, Upload, UserPlus } from 'lucide-react'
import { api, Patient } from '../api'
import { PatientForm, RELATIONS } from '../app/patientForms'
import { useT } from '../app/context'
import { age, initials, PageHead } from '../app/ui'
import { DataTable } from '../app/DataTable'

export { PatientForm } from '../app/patientForms'

export default function Patients() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const [list, setList] = useState<Patient[]>([])
  const [q, setQ] = useState('')
  const [showNew, setShowNew] = useState(params.get('new') === '1')
  const load = () => api.patients(q).then(setList)
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t) }, [q])

  const years = (dob?: string) => dob ? Math.floor((Date.now() - new Date(dob).getTime()) / 31557600000) : null

  return (
    <>
      <PageHead title={useT()('page.patients')} sub={`${list.length} records loaded`}>
        <Link className="btn secondary" to="/app/data"><Upload size={16} /> Import</Link>
        <button className="btn" onClick={() => setShowNew(true)}><UserPlus size={16} /> Register patient</button>
      </PageHead>
      <DataTable rows={list} rowKey={p => p.id} storageKey="patients" exportName="patients" onRowClick={p => nav('/app/patients/' + p.id)}
        toolbar={<div className="search" style={{ maxWidth: 260 }}><Search size={16} /><input placeholder="Server search (all records)" value={q} onChange={e => setQ(e.target.value)} /></div>}
        columns={[
          { key: 'fullName', label: 'Patient', render: p => <div className="row" style={{ gap: 10 }}><div className="avatar">{initials(p.fullName)}</div><div><div className="bold">{p.fullName}</div><div className="small muted">{p.email}</div></div></div> },
          { key: 'uhid', label: 'UHID', render: p => <span className="mono">{p.uhid}</span> },
          { key: 'age', label: 'Age', type: 'number', value: p => years(p.dob), render: p => <>{age(p.dob)}</> },
          { key: 'gender', label: 'Sex', type: 'enum' },
          { key: 'phone', label: 'Mobile', render: p => <span className="mono">{p.phone}</span> },
          { key: 'familyName', label: 'Family', type: 'enum', render: p => p.familyName ? <span className="badge" title={p.relation ? RELATIONS[p.relation] : ''}>{p.familyName}</span> : <span className="muted">—</span> },
          { key: 'city', label: 'City', type: 'enum', hidden: true },
          { key: 'email', label: 'Email', hidden: true },
          { key: 'bloodGroup', label: 'Blood', type: 'enum', render: p => p.bloodGroup ? <span className="badge">{p.bloodGroup}</span> : <span className="muted">—</span> },
          { key: 'allergies', label: 'Allergies', render: p => p.allergies ? <span className="badge bad">{p.allergies}</span> : <span className="muted">—</span> },
          { key: 'address', label: 'Address', hidden: true },
          { key: 'createdAt', label: 'Registered', type: 'date' },
        ]} />
      {showNew && <PatientForm onClose={() => { setShowNew(false); setParams({}) }} onSaved={p => { setShowNew(false); nav('/app/patients/' + p.id) }} />}
    </>
  )
}
