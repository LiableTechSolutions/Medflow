import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { api, TenantRow } from '../../api'
import { DataTable } from '../../app/DataTable'
import { fmtDate, money, PageHead } from '../../app/ui'
import { editionLabel, NewCustomerModal, TenantStatus } from './shared'

export default function Customers() {
  const nav = useNavigate()
  const [list, setList] = useState<TenantRow[]>([])
  const [creating, setCreating] = useState(false)
  useEffect(() => { api.platform.tenants().then(setList) }, [])
  return (
    <>
      <PageHead title="Customers" sub={`${list.length} workspaces · ${money(list.filter(t => t.status === 'ACTIVE').reduce((s, t) => s + Number(t.mrr), 0))} active MRR`}>
        <button className="btn" onClick={() => setCreating(true)}><Plus size={16} /> New customer</button>
      </PageHead>
      <DataTable rows={list} rowKey={t => t.id} storageKey="platform-customers" exportName="customers" onRowClick={t => nav('/platform/customers/' + t.id)}
        columns={[
          { key: 'name', label: 'Customer', render: t => <><b>{t.name}</b><div className="small muted">/{t.slug} · {t.city}</div></> },
          { key: 'edition', label: 'Edition', type: 'enum', value: t => editionLabel(t.edition) },
          { key: 'plan', label: 'Plan', type: 'enum' },
          { key: 'billingCycle', label: 'Cycle', type: 'enum', hidden: true },
          { key: 'source', label: 'Source', type: 'enum', value: t => t.source === 'SELF_SIGNUP' ? 'Self-signup' : 'Sales', hidden: true },
          { key: 'seats', label: 'Seats', type: 'number' },
          { key: 'mrr', label: 'MRR', type: 'money' },
          { key: 'discountMrr', label: 'Discount / mo', type: 'money', hidden: true },
          { key: 'couponCode', label: 'Coupon', type: 'enum', hidden: true },
          { key: 'patients', label: 'Patients', type: 'number' },
          { key: 'appointments30d', label: 'Appts 30d', type: 'number' },
          { key: 'modulesOn', label: 'Modules', type: 'number' },
          { key: 'contactEmail', label: 'Contact', hidden: true },
          { key: 'createdAt', label: 'Since', type: 'date', render: t => <span className="small muted">{fmtDate(t.createdAt)}</span> },
          { key: 'trialEnds', label: 'Trial ends', type: 'date', hidden: true },
          { key: 'status', label: 'Status', type: 'enum', render: t => <TenantStatus s={t.status} /> },
        ]} />
      {creating && <NewCustomerModal onClose={() => setCreating(false)} onCreated={id => nav('/platform/customers/' + id)} />}
    </>
  )
}
