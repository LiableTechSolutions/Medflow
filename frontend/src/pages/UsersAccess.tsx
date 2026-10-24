import { useEffect, useState } from 'react'
import { Copy, KeyRound, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { AccessMatrix, api, Doctor, RoleInfo, UserForm, UserRow } from '../api'
import { useApp } from '../app/context'
import { Modal } from '../app/ui'
import { TempPasswordModal } from '../app/password'
import { PhoneInput } from '../app/phone'

export const ROLE_LABELS: Record<string, string> = {
  ADMIN: 'Administrator', DOCTOR: 'Doctor', NURSE: 'Nurse', RECEPTION: 'Front desk', PHARMACIST: 'Pharmacist',
  LAB_TECH: 'Lab technician', ACCOUNTANT: 'Accountant',
}

/** Label for built-in roles; custom roles (C_OT_TECHNICIAN) use the server name or a readable form of the code. */
export function roleLabel(code: string, names?: Record<string, string>) {
  if (names?.[code]) return names[code]
  if (ROLE_LABELS[code]) return ROLE_LABELS[code]
  const s = code.replace(/^C_/, '').replace(/_/g, ' ').toLowerCase()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export const MODULE_LABELS: Record<string, string> = {
  PAT: 'Patients', APT: 'Appointments', QUE: 'Queue', OPD: 'OPD / EMR', IPD: 'In-patients (IPD)', OTM: 'Operation theatre',
  BIL: 'Billing', INS: 'Insurance & TPA', PHM: 'Pharmacy', LAB: 'Laboratory', CRM: 'Patient CRM', HRM: 'HR & roster',
  AIX: 'AI Services', CMS: 'Website & CMS', RPT: 'Reports', SET: 'Settings & users',
}

type Editing = UserForm & { id?: number }

export function Users() {
  const { toast, user: me, reload } = useApp()
  const [list, setList] = useState<UserRow[]>([])
  const [roles, setRoles] = useState<RoleInfo[]>([])
  const [doctors, setDoctors] = useState<Doctor[]>([])
  const [f, setF] = useState<Editing | null>(null)
  const [created, setCreated] = useState<{ email: string; tempPassword: string } | null>(null)
  const [reset, setReset] = useState<{ email: string; tempPassword: string } | null>(null)
  useEffect(() => { api.users().then(setList); api.roles().then(setRoles); api.doctors().then(setDoctors) }, [])
  const names = Object.fromEntries(roles.map(r => [r.code, r.name]))
  const linked = new Map(list.filter(u => u.doctorId).map(u => [u.doctorId!, u]))

  const save = async () => {
    if (!f) return
    try {
      if (f.id) {
        setList(await api.updateUser(f.id, f)); toast('User updated')
        if (f.id === me?.id) await reload()
      } else {
        const r = await api.createUser(f); setList(r.users); setCreated({ email: r.email, tempPassword: r.tempPassword })
      }
      setF(null); api.roles().then(setRoles)
    } catch (e) { toast((e as Error).message, true) }
  }
  const resetPw = async (u: UserRow) => {
    if (!window.confirm(`Reset the password for ${u.fullName}? They will be signed out and get a temporary password.`)) return
    try { setReset(await api.resetUserPassword(u.id)) } catch (e) { toast((e as Error).message, true) }
  }
  const edit = (u: UserRow) => setF({ id: u.id, fullName: u.fullName, email: u.email, role: u.role, extraRoles: u.roles.filter(r => r !== u.role), doctorId: u.doctorId ?? null, phone: u.phone ?? '' })
  const toggleExtra = (code: string) => f && setF({ ...f, extraRoles: f.extraRoles.includes(code) ? f.extraRoles.filter(r => r !== code) : [...f.extraRoles, code] })
  const wantsDoctor = !!f && (f.role === 'DOCTOR' || f.extraRoles.includes('DOCTOR') || !!f.doctorId)

  return (
    <div className="card">
      <div className="card-head"><h3>Users</h3>
        <button className="btn sm" onClick={() => setF({ fullName: '', email: '', role: 'RECEPTION', extraRoles: [], doctorId: null })}><Plus size={14} /> Invite user</button></div>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead><tr><th>Name</th><th>Email</th><th>Roles</th><th>Doctor profile</th><th /></tr></thead>
          <tbody>{list.map(u => (
            <tr key={u.id}>
              <td><b>{u.fullName}</b>{u.id === me?.id && <span className="badge primary" style={{ marginLeft: 6 }}>You</span>}</td>
              <td className="muted">{u.email}{u.mfaEnabled && <span className="badge good" style={{ marginLeft: 6 }} title="Two-step login on">2-step</span>}</td>
              <td><div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>{u.roles.map(r =>
                <span key={r} className={'badge ' + (r === u.role ? 'primary' : '')} title={r === u.role ? 'Primary role (default dashboard)' : 'Extra role'}>{roleLabel(r, names)}</span>)}</div></td>
              <td className="small">{u.doctorName ?? <span className="muted">—</span>}</td>
              <td className="right"><div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                <button className="btn ghost sm" onClick={() => resetPw(u)}><KeyRound size={13} /> Reset password</button>
                <button className="btn ghost sm" onClick={() => edit(u)}><Pencil size={13} /> Edit</button></div></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="card-pad small muted">A user can hold several roles, for example an owner who is both <b>Administrator</b> and <b>Doctor</b>.
        They get everything any of their roles allows, and switch their dashboard with “View as” in the top bar.</div>

      {f && (
        <Modal title={f.id ? `Edit ${f.fullName}` : 'Invite user'} onClose={() => setF(null)}
          footer={<><button className="btn secondary" onClick={() => setF(null)}>Cancel</button><button className="btn" onClick={save}>{f.id ? 'Save' : 'Create user'}</button></>}>
          <div className="form-grid">
            {!f.id && <>
              <label className="field full">Full name<input autoFocus value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} /></label>
              <label className="field full">Email<input value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></label>
              <label className="field full">Mobile (for password-reset codes by SMS)<PhoneInput value={f.phone} onChange={v => setF({ ...f, phone: v })} /></label>
            </>}
            <label className="field full"><span>Primary role <span className="small muted">(decides their default dashboard)</span></span>
              <select value={f.role} onChange={e => setF({ ...f, role: e.target.value, extraRoles: f.extraRoles.filter(r => r !== e.target.value) })}>
                {roles.map(r => <option key={r.code} value={r.code}>{r.name}</option>)}</select></label>
            <div className="field full">Also works as
              <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                {roles.filter(r => r.code !== f.role).map(r => (
                  <label key={r.code} className={'chip-check' + (f.extraRoles.includes(r.code) ? ' on' : '')}>
                    <input type="checkbox" checked={f.extraRoles.includes(r.code)} onChange={() => toggleExtra(r.code)} /> {r.name}</label>
                ))}
              </div>
            </div>
            {wantsDoctor && (
              <label className="field full"><span>Doctor profile <span className="small muted">(own OPD list, prescriptions in their name, OT surgeon)</span></span>
                <select value={f.doctorId ?? ''} onChange={e => setF({ ...f, doctorId: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Not linked</option>
                  {doctors.map(d => {
                    const other = linked.get(d.id ?? -1)
                    const busy = !!other && other.id !== f.id
                    return <option key={d.id} value={d.id} disabled={busy}>{d.fullName} · {d.specialty}{busy ? ` (linked to ${other!.fullName})` : ''}</option>
                  })}
                </select></label>
            )}
            {f.id === me?.id && <div className="full alert info small"><ShieldCheck size={14} /> You can give yourself extra roles. You can't remove your own Administrator role.</div>}
          </div>
        </Modal>
      )}

      {reset && <TempPasswordModal title="Password reset" email={reset.email} password={reset.tempPassword} onClose={() => setReset(null)} />}
      {created && (
        <Modal title="User created" onClose={() => setCreated(null)} footer={<button className="btn" onClick={() => setCreated(null)}>Done</button>}>
          <div className="stack">
            <div className="alert info"><KeyRound size={18} /><div>Share these details with the user. The password is shown only once.</div></div>
            {[['Email', created.email], ['Temporary password', created.tempPassword]].map(([k, v]) => (
              <div className="row" key={k}><span className="muted small" style={{ width: 140 }}>{k}</span><b className="mono" style={{ flex: 1 }}>{v}</b>
                <button className="icon-btn" onClick={() => navigator.clipboard?.writeText(v)}><Copy size={15} /></button></div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  )
}

export function Access() {
  const { toast } = useApp()
  const [m, setM] = useState<AccessMatrix | null>(null)
  const [roles, setRoles] = useState<RoleInfo[]>([])
  const [adding, setAdding] = useState<{ name: string; copyFrom: string } | null>(null)
  useEffect(() => { api.access().then(setM); api.roles().then(setRoles) }, [])
  if (!m) return null

  const set = async (role: string, mod: string, view: boolean, edit: boolean) => {
    try { setM(await api.setAccess(role, mod, { view, edit })) } catch (e) { toast((e as Error).message, true) }
  }
  const addRole = async () => {
    if (!adding) return
    try { setRoles(await api.createRole(adding.name, adding.copyFrom || undefined)); setM(await api.access()); setAdding(null); toast('Role created') }
    catch (e) { toast((e as Error).message, true) }
  }
  const removeRole = async (code: string) => {
    if (!confirm(`Delete the role “${roleLabel(code, m.roleNames)}”?`)) return
    try { setRoles(await api.deleteRole(code)); setM(await api.access()); toast('Role deleted') } catch (e) { toast((e as Error).message, true) }
  }
  const info = new Map(roles.map(r => [r.code, r]))

  return (
    <div className="card">
      <div className="card-head"><h3><ShieldCheck size={16} style={{ verticalAlign: -3 }} /> Role permissions</h3>
        <div className="row"><span className="small muted hide-sm">Administrators always have full access.</span>
          <button className="btn sm" onClick={() => setAdding({ name: '', copyFrom: '' })}><Plus size={14} /> New role</button></div></div>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead><tr><th>Module</th>{m.roles.map(r => {
            const ri = info.get(r)
            return (
              <th key={r} style={{ textAlign: 'center' }}>{roleLabel(r, m.roleNames)}
                <div className="small muted" style={{ fontWeight: 400 }}>{ri?.users ?? 0} users
                  {ri && !ri.builtIn && <button className="icon-btn" title="Delete role" style={{ marginLeft: 4, width: 22, height: 22 }} onClick={() => removeRole(r)}><Trash2 size={12} /></button>}</div>
              </th>
            )
          })}</tr></thead>
          <tbody>{m.modules.map(mod => (
            <tr key={mod}>
              <td><b>{MODULE_LABELS[mod] ?? mod}</b></td>
              {m.roles.map(r => {
                const p = m.matrix[r][mod]
                return (
                  <td key={r} style={{ textAlign: 'center' }}>
                    <div className="seg" style={{ padding: 2 }}>
                      {[['none', 'Off'], ['view', 'View'], ['edit', 'Edit']].map(([k, l]) => {
                        const active = k === 'none' ? !p.view : k === 'view' ? p.view && !p.edit : p.edit
                        return <button key={k} className={active ? 'active' : ''} style={{ padding: '4px 8px', fontSize: 12 }}
                          onClick={() => set(r, mod, k !== 'none', k === 'edit')}>{l}</button>
                      })}
                    </div>
                  </td>
                )
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="card-pad small muted">“Off” hides the module from that role's menu and blocks it on the server. “View” is read-only. “Edit” allows creating and changing records.
        A user with several roles gets the combined access of all of them. Modules switched off for the whole workspace (Modules page) stay hidden for everyone.</div>

      {adding && (
        <Modal title="New role" onClose={() => setAdding(null)}
          footer={<><button className="btn secondary" onClick={() => setAdding(null)}>Cancel</button><button className="btn" onClick={addRole}>Create role</button></>}>
          <div className="form-grid">
            <label className="field full">Role name<input autoFocus placeholder="e.g. Nurse in-charge, OT technician" value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} /></label>
            <label className="field full">Start with the access of
              <select value={adding.copyFrom} onChange={e => setAdding({ ...adding, copyFrom: e.target.value })}>
                <option value="">Nothing (set it up from scratch)</option>
                {m.roles.map(r => <option key={r} value={r}>{roleLabel(r, m.roleNames)}</option>)}</select></label>
          </div>
        </Modal>
      )}
    </div>
  )
}
