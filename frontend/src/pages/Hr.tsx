import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarDays, ChevronLeft, ChevronRight, Copy, IndianRupee, Plus, UserCheck, Users } from 'lucide-react'
import { api, LeaveReq, Row, Shift, Staff } from '../api'
import { useApp } from '../app/context'
import { DataTable } from '../app/DataTable'
import { fmtDate, Modal, money, PageHead, Stat, Switch, today } from '../app/ui'

const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA') }
const monday = () => { const d = new Date(); const day = (d.getDay() + 6) % 7; d.setDate(d.getDate() - day); return d.toLocaleDateString('en-CA') }

function StaffTab() {
  const { toast, can } = useApp()
  const [list, setList] = useState<Staff[]>([])
  const [edit, setEdit] = useState<Staff | null>(null)
  useEffect(() => { api.hr.staff().then(setList) }, [])
  const save = async () => { if (!edit) return; try { setList(await api.hr.saveStaff(edit)); setEdit(null); toast('Staff saved') } catch (e) { toast((e as Error).message, true) } }
  return (
    <>
      <DataTable rows={list} rowKey={s => s.id!} storageKey="hr-staff" exportName="staff" title="Staff directory" onRowClick={s => can('HRM', 'edit') && setEdit(s)}
        actions={can('HRM', 'edit') && <button className="btn sm" onClick={() => setEdit({ fullName: '', designation: '', department: 'Nursing', salary: 0, active: true })}><Plus size={14} /> Add staff</button>}
        columns={[
          { key: 'empCode', label: 'Code', render: s => <span className="mono small">{s.empCode}</span> },
          { key: 'fullName', label: 'Name', render: s => <b>{s.fullName}</b> },
          { key: 'designation', label: 'Designation', type: 'enum' },
          { key: 'department', label: 'Department', type: 'enum' },
          { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email', hidden: true },
          { key: 'joinDate', label: 'Joined', type: 'date' },
          { key: 'salary', label: 'Monthly salary', type: 'money' },
          { key: 'active', label: 'Status', type: 'enum', value: s => s.active ? 'Active' : 'Inactive', render: s => <span className={'badge ' + (s.active ? 'ok' : '')}>{s.active ? 'Active' : 'Inactive'}</span> },
        ]} />
      {edit && (
        <Modal title={edit.id ? 'Edit staff' : 'Add staff'} onClose={() => setEdit(null)} footer={<><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save</button></>}>
          <div className="form-grid">
            <label className="field full">Full name<input value={edit.fullName} onChange={e => setEdit({ ...edit, fullName: e.target.value })} /></label>
            <label className="field">Designation<input value={edit.designation} onChange={e => setEdit({ ...edit, designation: e.target.value })} placeholder="e.g. Staff Nurse" /></label>
            <label className="field">Department<select value={edit.department} onChange={e => setEdit({ ...edit, department: e.target.value })}>{['Nursing', 'Laboratory', 'Pharmacy', 'Front office', 'Billing', 'Radiology', 'Support', 'Administration'].map(x => <option key={x}>{x}</option>)}</select></label>
            <label className="field">Phone<input value={edit.phone ?? ''} onChange={e => setEdit({ ...edit, phone: e.target.value })} /></label>
            <label className="field">Email<input value={edit.email ?? ''} onChange={e => setEdit({ ...edit, email: e.target.value })} /></label>
            <label className="field">Joining date<input type="date" value={edit.joinDate ?? ''} onChange={e => setEdit({ ...edit, joinDate: e.target.value })} /></label>
            <label className="field">Monthly salary (₹)<input type="number" value={edit.salary} onChange={e => setEdit({ ...edit, salary: Number(e.target.value) })} /></label>
            {edit.id && <div className="row"><Switch checked={edit.active} onChange={v => setEdit({ ...edit, active: v })} /> Active</div>}
          </div>
        </Modal>
      )}
    </>
  )
}

function RosterTab() {
  const { toast, can } = useApp()
  const [from, setFrom] = useState(monday())
  const [d, setD] = useState<{ shifts: Shift[]; staff: Staff[]; entries: Row[] } | null>(null)
  const load = () => api.hr.roster(from).then(setD)
  useEffect(() => { load() }, [from])
  if (!d) return null
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i))
  const get = (staffId: number, day: string) => d.entries.find(e => Number(e.staff_id) === staffId && String(e.duty_date).slice(0, 10) === day)?.shift_id as number | undefined
  const cycle = async (s: Staff, day: string) => {
    if (!can('HRM', 'edit')) return
    const cur = get(s.id!, day)
    const idx = d.shifts.findIndex(x => x.id === cur)
    const next = idx === d.shifts.length - 1 ? null : d.shifts[idx + 1]?.id ?? null
    await api.hr.setRoster(s.id!, day, next); load()
  }
  return (
    <div className="card">
      <div className="card-head">
        <div className="row"><button className="icon-btn" onClick={() => setFrom(addDays(from, -7))}><ChevronLeft size={18} /></button>
          <b>{fmtDate(from)} – {fmtDate(addDays(from, 6))}</b><button className="icon-btn" onClick={() => setFrom(addDays(from, 7))}><ChevronRight size={18} /></button>
          <button className="btn secondary sm" onClick={() => setFrom(monday())}>This week</button></div>
        <div className="row">{d.shifts.map(s => <span key={s.id} className="row small" style={{ gap: 6 }}><span className="dot" style={{ background: s.color }} />{s.name} {s.startTime}–{s.endTime}</span>)}
          {can('HRM', 'edit') && <button className="btn secondary sm" onClick={async () => { const r = await api.hr.copyWeek(from); toast(`Copied ${r.copied} duties to next week`) }}><Copy size={13} /> Copy to next week</button>}</div>
      </div>
      <div className="tbl-wrap"><table className="tbl">
        <thead><tr><th>Staff</th>{days.map(x => <th key={x} style={{ textAlign: 'center' }}>{new Date(x + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' })}</th>)}</tr></thead>
        <tbody>{d.staff.map(s => (
          <tr key={s.id}><td><b>{s.fullName}</b><div className="small muted">{s.designation}</div></td>
            {days.map(x => {
              const sh = d.shifts.find(y => y.id === get(s.id!, x))
              return <td key={x} style={{ textAlign: 'center', cursor: can('HRM', 'edit') ? 'pointer' : 'default', background: x === today() ? 'var(--primary-soft)' : undefined }} onClick={() => cycle(s, x)}>
                {sh ? <span className="badge" style={{ background: sh.color, color: '#fff' }}>{sh.code}</span> : <span className="muted small">off</span>}</td>
            })}</tr>))}
        </tbody></table></div>
      <div className="card-pad small muted">Click a cell to cycle Morning → Evening → Night → Off. Approved leave clears the roster automatically.</div>
    </div>
  )
}

function AttendanceTab() {
  const { can } = useApp()
  const [date, setDate] = useState(today())
  const [rows, setRows] = useState<Row[]>([])
  useEffect(() => { api.hr.attendance(date).then(setRows) }, [date])
  const mark = async (r: Row, status: string) => setRows(await api.hr.mark(Number(r.staff_id), date, status, status === 'PRESENT' ? new Date().toTimeString().slice(0, 5) : undefined))
  return (
    <DataTable rows={rows} rowKey={r => String(r.staff_id)} storageKey="hr-attendance" exportName={`attendance_${date}`}
      toolbar={<input type="date" value={date} onChange={e => setDate(e.target.value)} />}
      columns={[
        { key: 'full_name', label: 'Staff', render: r => <><b>{String(r.full_name)}</b><div className="small muted">{String(r.designation)}</div></> },
        { key: 'department', label: 'Department', type: 'enum' },
        { key: 'shift_name', label: 'Rostered shift', type: 'enum', value: r => r.shift_name ? `${r.shift_name} ${r.start_time}–${r.end_time}` : 'Off' },
        { key: 'check_in', label: 'In' },
        { key: 'status', label: 'Status', type: 'enum', value: r => r.status ?? 'NOT MARKED', render: r => (
          <div className="seg" onClick={e => e.stopPropagation()}>{['PRESENT', 'HALF_DAY', 'LEAVE', 'ABSENT'].map(s => (
            <button key={s} disabled={!can('HRM', 'edit')} className={r.status === s ? 'active' : ''} style={{ fontSize: 12, padding: '4px 8px' }} onClick={() => mark(r, s)}>{s.replace('_', ' ').toLowerCase()}</button>))}</div>) },
      ]} />
  )
}

function LeaveTab() {
  const { toast, can } = useApp()
  const [list, setList] = useState<LeaveReq[]>([])
  const [staff, setStaff] = useState<Staff[]>([])
  const [f, setF] = useState<{ staffId: number; fromDate: string; toDate: string; leaveType: string; reason: string } | null>(null)
  useEffect(() => { api.hr.leaves().then(setList); api.hr.staff().then(setStaff) }, [])
  return (
    <>
      <DataTable rows={list} rowKey={l => l.id} storageKey="hr-leaves" title="Leave requests"
        actions={<button className="btn sm" onClick={() => setF({ staffId: staff[0]?.id ?? 0, fromDate: today(), toDate: today(), leaveType: 'CASUAL', reason: '' })}><Plus size={14} /> Apply leave</button>}
        columns={[
          { key: 'staffName', label: 'Staff', render: l => <b>{l.staffName}</b> },
          { key: 'leaveType', label: 'Type', type: 'enum' },
          { key: 'fromDate', label: 'From', type: 'date' }, { key: 'toDate', label: 'To', type: 'date' },
          { key: 'days', label: 'Days', type: 'number', value: l => Math.round((new Date(l.toDate).getTime() - new Date(l.fromDate).getTime()) / 86400000) + 1 },
          { key: 'reason', label: 'Reason' },
          { key: 'status', label: 'Status', type: 'enum', render: l => l.status === 'PENDING' && can('HRM', 'edit')
            ? <div className="row" style={{ gap: 6 }} onClick={e => e.stopPropagation()}>
                <button className="btn sm" onClick={async () => { setList(await api.hr.decide(l.id, 'APPROVED')); toast('Leave approved — roster updated') }}>Approve</button>
                <button className="btn secondary sm" onClick={async () => setList(await api.hr.decide(l.id, 'REJECTED'))}>Reject</button></div>
            : <span className={'badge ' + (l.status === 'APPROVED' ? 'ok' : l.status === 'REJECTED' ? 'bad' : 'warn')}>{l.status.toLowerCase()}</span> },
        ]} />
      {f && (
        <Modal title="Apply for leave" onClose={() => setF(null)} footer={<><button className="btn secondary" onClick={() => setF(null)}>Cancel</button>
          <button className="btn" onClick={async () => { try { setList(await api.hr.applyLeave(f)); setF(null); toast('Leave request submitted') } catch (e) { toast((e as Error).message, true) } }}>Submit</button></>}>
          <div className="form-grid">
            <label className="field full">Staff<select value={f.staffId} onChange={e => setF({ ...f, staffId: Number(e.target.value) })}>{staff.map(s => <option key={s.id} value={s.id}>{s.fullName}</option>)}</select></label>
            <label className="field">From<input type="date" value={f.fromDate} onChange={e => setF({ ...f, fromDate: e.target.value })} /></label>
            <label className="field">To<input type="date" value={f.toDate} onChange={e => setF({ ...f, toDate: e.target.value })} /></label>
            <label className="field">Type<select value={f.leaveType} onChange={e => setF({ ...f, leaveType: e.target.value })}>{['CASUAL', 'SICK', 'EARNED', 'MATERNITY', 'COMP_OFF', 'UNPAID'].map(x => <option key={x}>{x}</option>)}</select></label>
            <label className="field full">Reason<input value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></label>
          </div>
        </Modal>
      )}
    </>
  )
}

function PayoutTab() {
  const { toast, can } = useApp()
  const [from, setFrom] = useState(today().slice(0, 8) + '01')
  const [to, setTo] = useState(today())
  const [rows, setRows] = useState<Row[]>([])
  const load = () => api.hr.payouts(from, to).then(setRows)
  useEffect(() => { load() }, [from, to])
  return (
    <DataTable rows={rows} rowKey={r => String(r.id)} storageKey="hr-payouts" exportName={`doctor_payouts_${from}_${to}`} title={<>Doctor payouts · {money(rows.reduce((s, r) => s + Number(r.payout), 0))}</>}
      toolbar={<div className="row small"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /><span className="muted">to</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></div>}
      columns={[
        { key: 'full_name', label: 'Doctor', render: r => <><b>{String(r.full_name)}</b><div className="small muted">{String(r.specialty)}</div></> },
        { key: 'consultations', label: 'Consultations', type: 'number' },
        { key: 'admissions', label: 'Admissions', type: 'number' },
        { key: 'fee', label: 'Fee', type: 'money' },
        { key: 'gross', label: 'Gross billed', type: 'money' },
        { key: 'revenue_share', label: 'Share %', type: 'number', render: r => can('HRM', 'edit')
          ? <input type="number" min={0} max={100} defaultValue={Number(r.revenue_share)} style={{ width: 70 }} onClick={e => e.stopPropagation()}
              onBlur={async e => { await api.hr.setShare(Number(r.id), Number(e.target.value)); toast('Share updated'); load() }} />
          : <>{String(r.revenue_share)}%</> },
        { key: 'payout', label: 'Payout', type: 'money' },
      ]} />
  )
}

export default function Hr() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'staff'
  const [d, setD] = useState<Row | null>(null)
  useEffect(() => { api.hr.dashboard().then(setD) }, [tab])
  return (
    <>
      <PageHead title="HR & Roster" sub="Staff, duty roster, attendance, leave and doctor payouts" />
      {d && <div className="grid g4" style={{ marginBottom: 16 }}>
        <Stat icon={<Users size={20} />} label="Active staff" value={String(d.staff)} sub={`${money(Number(d.payroll))} monthly payroll`} />
        <Stat icon={<UserCheck size={20} />} label="Present today" value={String(d.present)} sub={`${d.unmarked} not marked`} tone="#15803d" />
        <Stat icon={<CalendarDays size={20} />} label="On leave / absent" value={`${d.onLeave} / ${d.absent}`} tone="#b45309" />
        <Stat icon={<IndianRupee size={20} />} label="Leave requests" value={String(d.pendingLeaves)} sub="awaiting approval" tone="#1d4ed8" />
      </div>}
      <div className="tabs">{[['staff', 'Staff'], ['roster', 'Duty roster'], ['attendance', 'Attendance'], ['leave', 'Leave'], ['payouts', 'Doctor payouts']].map(([k, l]) =>
        <button key={k} className={'tab' + (tab === k ? ' active' : '')} onClick={() => setParams({ tab: k })}>{l}</button>)}</div>
      {tab === 'staff' && <StaffTab />}
      {tab === 'roster' && <RosterTab />}
      {tab === 'attendance' && <AttendanceTab />}
      {tab === 'leave' && <LeaveTab />}
      {tab === 'payouts' && <PayoutTab />}
    </>
  )
}
