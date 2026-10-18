import { ReactNode } from 'react'
import { BarChart3, Bed, Bot, ShieldCheck, CalendarDays, ClipboardList, FlaskConical, Globe, HeartHandshake, Lock, PackagePlus, Pill, Receipt, Scissors, Stethoscope, UserCog, Users } from 'lucide-react'
import { api } from '../api'
import { useApp, useT } from '../app/context'
import { PageHead, Switch } from '../app/ui'

const ICONS: Record<string, ReactNode> = {
  PAT: <Users />, QUE: <ClipboardList />, APT: <CalendarDays />, CMS: <Globe />, OPD: <Stethoscope />, BIL: <Receipt />,
  PHM: <Pill />, LAB: <FlaskConical />, IPD: <Bed />, AIX: <Bot />, RPT: <BarChart3 />, CRM: <HeartHandshake />, HRM: <UserCog />, INS: <ShieldCheck />, OTM: <Scissors />,
}
const READY = new Set(['PAT', 'APT', 'QUE', 'OPD', 'BIL', 'PHM', 'LAB', 'CMS', 'RPT', 'IPD', 'CRM', 'HRM', 'AIX', 'INS', 'OTM'])

const NOT_IN_PLAN = 'This module is not included in your current plan. Contact your MedFlow account manager to add it.'

export default function Marketplace() {
  const { modules, reload, toast } = useApp()
  const toggle = async (code: string, on: boolean) => {
    const m = modules.find(x => x.code === code)
    if (m && m.licensed === false) return toast(NOT_IN_PLAN, true)
    try { await api.toggleModule(code, on); await reload(); toast(`${on ? 'Switched on' : 'Switched off'} ${m?.name}`) }
    catch (e) { toast((e as Error).message, true) }
  }
  const inPlan = modules.filter(m => m.licensed !== false)
  const on = inPlan.filter(m => m.enabled).length
  return (
    <>
      <PageHead title={useT()('page.modules')} sub="Switch your modules on or off — menus, permissions and screens adapt instantly" />
      <div className="card card-pad row" style={{ marginBottom: 16, alignItems: 'flex-start' }}>
        <PackagePlus size={20} className="muted" />
        <div style={{ flex: 1 }}><b>{`Your plan includes ${inPlan.length} of ${modules.length} modules`}</b> · {`${on} switched on.`}
          <div className="small muted">Switching a module off hides it for everyone in your workspace; your data is kept and comes back when you switch it on.
            Modules marked “Not in your plan” can be added by your MedFlow account manager.</div></div>
      </div>
      <div className="grid g3">
        {modules.map(m => {
          const locked = m.licensed === false
          return (
            <div key={m.code} className={'card mod-card' + (locked ? ' locked' : '')}>
              <div className="row"><div className="mod-icon">{locked ? <Lock /> : ICONS[m.code]}</div><div style={{ flex: 1 }}><b>{m.name}</b><div className="small muted">{m.code}</div></div></div>
              <div className="muted">{m.description}</div>
              <div className="row" style={{ marginTop: 'auto' }}>
                {locked ? <span className="badge warn"><Lock size={11} /> Not in your plan</span>
                  : !READY.has(m.code) ? <span className="badge info">Coming soon</span> : m.enabled ? <span className="badge ok">On</span> : <span className="badge">Off</span>}
                <span className="spacer" />
                <div style={{ flex: 'none', display: 'flex' }} title={locked ? NOT_IN_PLAN : undefined}
                  onClickCapture={e => { if (locked) { e.preventDefault(); e.stopPropagation(); toast(NOT_IN_PLAN, true) } }}>
                  <Switch checked={m.enabled && !locked} onChange={v => toggle(m.code, v)} />
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
