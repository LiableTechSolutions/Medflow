import { useEffect, useState } from 'react'
import { Copy, Plus, Search, Tag } from 'lucide-react'
import { api, Coupon, Plan, Row } from '../../api'
import { useApp } from '../../app/context'
import { Empty, fmtDate, Modal, money, PageHead, Stat, Switch } from '../../app/ui'

const BLANK: Coupon = {
  code: '', description: '', discountType: 'PERCENT', discountValue: 10, duration: 'ONCE', durationMonths: 3, appliesTo: null,
  minSeats: 1, maxRedemptions: null, redeemedCount: 0, validFrom: null, validTo: null, newCustomersOnly: true, active: true,
}

export function couponSummary(c: Coupon) {
  const amt = c.discountType === 'PERCENT' ? `${Number(c.discountValue)}% off` : `${money(c.discountValue)} off`
  return c.duration === 'FOREVER' ? `${amt} every month` : c.duration === 'REPEATING' ? `${amt} for ${c.durationMonths} months` : `${amt} first month`
}

function couponState(c: Coupon): [string, string] {
  const today = new Date().toLocaleDateString('en-CA')
  if (!c.active) return ['Disabled', '']
  if (c.validTo && c.validTo < today) return ['Expired', 'bad']
  if (c.validFrom && c.validFrom > today) return ['Scheduled', 'info']
  if (c.maxRedemptions && c.redeemedCount >= c.maxRedemptions) return ['Used up', 'warn']
  return ['Live', 'ok']
}

function randomCode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return 'MF' + Array.from({ length: 6 }, () => a[Math.floor(Math.random() * a.length)]).join('')
}

export default function Coupons() {
  const { toast } = useApp()
  const [list, setList] = useState<Coupon[]>([])
  const [plans, setPlans] = useState<Plan[]>([])
  const [edit, setEdit] = useState<Coupon | null>(null)
  const [usage, setUsage] = useState<{ c: Coupon; rows: Row[] } | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => { api.platform.coupons().then(setList); api.platform.plans().then(setPlans) }, [])
  const save = async () => {
    if (!edit) return
    try { setList(await api.platform.saveCoupon(edit)); setEdit(null); toast('Coupon saved') } catch (e) { toast((e as Error).message, true) }
  }
  const toggle = async (c: Coupon, active: boolean) => { try { setList(await api.platform.saveCoupon({ ...c, active })) } catch (e) { toast((e as Error).message, true) } }
  const openUsage = async (c: Coupon) => setUsage({ c, rows: await api.platform.redemptions(c.id!) })
  const shown = list.filter(c => (c.code + (c.description ?? '')).toLowerCase().includes(q.toLowerCase()))
  const live = list.filter(c => couponState(c)[0] === 'Live').length
  const redeemed = list.reduce((s, c) => s + c.redeemedCount, 0)
  const applies = (edit?.appliesTo ?? '').split(',').filter(Boolean)

  return (
    <>
      <PageHead title="Coupons" sub="Promotional codes for signup and plan changes">
        <button className="btn" onClick={() => setEdit({ ...BLANK, code: randomCode() })}><Plus size={16} /> New coupon</button>
      </PageHead>
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Stat icon={<Tag size={20} />} label="Live coupons" value={live} sub={`${list.length} total`} tone="#4f46e5" />
        <Stat icon={<Tag size={20} />} label="Total redemptions" value={redeemed} tone="#15803d" />
        <Stat icon={<Tag size={20} />} label="Expiring in 14 days" value={list.filter(c => c.active && c.validTo && (new Date(c.validTo).getTime() - Date.now()) / 86400000 < 14 && couponState(c)[0] === 'Live').length} tone="#b45309" />
      </div>
      <div className="card">
        <div className="card-head"><div className="search" style={{ maxWidth: 320 }}><Search size={16} /><input placeholder="Search code or description" value={q} onChange={e => setQ(e.target.value)} /></div></div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Code</th><th>Discount</th><th>Eligibility</th><th>Validity</th><th className="right">Used</th><th>Status</th><th>On</th></tr></thead>
            <tbody>{shown.map(c => {
              const [state, tone] = couponState(c)
              return (
                <tr key={c.id} className="click" onClick={() => setEdit(c)}>
                  <td><b className="mono">{c.code}</b><div className="small muted">{c.description}</div></td>
                  <td>{couponSummary(c)}</td>
                  <td className="small">{c.appliesTo ? c.appliesTo.split(',').join(', ') : 'All plans'}{c.minSeats > 1 ? ` · min ${c.minSeats} seats` : ''}{c.newCustomersOnly ? ' · new customers' : ''}</td>
                  <td className="small">{c.validFrom ? fmtDate(c.validFrom) : 'Now'} → {c.validTo ? fmtDate(c.validTo) : 'No end'}</td>
                  <td className="right" onClick={e => { e.stopPropagation(); openUsage(c) }}><span className="badge primary" style={{ cursor: 'pointer' }}>{c.redeemedCount}{c.maxRedemptions ? ` / ${c.maxRedemptions}` : ''}</span></td>
                  <td><span className={'badge ' + tone}>{state}</span></td>
                  <td onClick={e => e.stopPropagation()}><Switch checked={c.active} onChange={v => toggle(c, v)} /></td>
                </tr>
              )
            })}</tbody>
          </table>
          {shown.length === 0 && <Empty text="No coupons yet." />}
        </div>
      </div>

      {edit && (
        <Modal title={edit.id ? `Edit ${edit.code}` : 'New coupon'} wide onClose={() => setEdit(null)}
          footer={<><span className="muted small" style={{ marginRight: 'auto' }}>{couponSummary(edit)}</span><button className="btn secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn" onClick={save}>Save coupon</button></>}>
          <div className="form-grid">
            <label className="field">Code
              <div className="row" style={{ flexWrap: 'nowrap' }}><input style={{ flex: 1, textTransform: 'uppercase' }} value={edit.code} onChange={e => setEdit({ ...edit, code: e.target.value.toUpperCase() })} />
                <button type="button" className="btn secondary" onClick={() => setEdit({ ...edit, code: randomCode() })}>Generate</button></div></label>
            <label className="field">Description (internal)<input value={edit.description ?? ''} onChange={e => setEdit({ ...edit, description: e.target.value })} /></label>
            <label className="field">Discount type<div className="seg">{(['PERCENT', 'FLAT'] as const).map(t => <button type="button" key={t} className={edit.discountType === t ? 'active' : ''} onClick={() => setEdit({ ...edit, discountType: t })}>{t === 'PERCENT' ? 'Percentage' : 'Flat amount (₹)'}</button>)}</div></label>
            <label className="field">{edit.discountType === 'PERCENT' ? 'Percent off' : 'Amount off per month (₹)'}<input type="number" min={1} max={edit.discountType === 'PERCENT' ? 100 : undefined} value={edit.discountValue} onChange={e => setEdit({ ...edit, discountValue: Number(e.target.value) })} /></label>
            <label className="field">Duration<div className="seg">{(['ONCE', 'REPEATING', 'FOREVER'] as const).map(d => <button type="button" key={d} className={edit.duration === d ? 'active' : ''} onClick={() => setEdit({ ...edit, duration: d })}>{d === 'ONCE' ? 'First month' : d === 'REPEATING' ? 'Several months' : 'Forever'}</button>)}</div></label>
            {edit.duration === 'REPEATING' ? <label className="field">Number of months<input type="number" min={1} value={edit.durationMonths ?? 3} onChange={e => setEdit({ ...edit, durationMonths: Number(e.target.value) })} /></label> : <div />}
            <div className="field full"><span>Applies to plans</span>
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className={'btn sm ' + (!applies.length ? '' : 'secondary')} onClick={() => setEdit({ ...edit, appliesTo: null })}>All plans</button>
                {plans.map(p => {
                  const on = applies.includes(p.code)
                  return <button type="button" key={p.code} className={'btn sm ' + (on ? '' : 'secondary')}
                    onClick={() => { const next = on ? applies.filter(x => x !== p.code) : [...applies, p.code]; setEdit({ ...edit, appliesTo: next.length ? next.join(',') : null }) }}>{p.name}</button>
                })}
              </div></div>
            <label className="field">Minimum seats<input type="number" min={1} value={edit.minSeats} onChange={e => setEdit({ ...edit, minSeats: Math.max(1, Number(e.target.value)) })} /></label>
            <label className="field">Maximum redemptions<input type="number" min={1} placeholder="Unlimited" value={edit.maxRedemptions ?? ''} onChange={e => setEdit({ ...edit, maxRedemptions: e.target.value ? Number(e.target.value) : null })} /></label>
            <label className="field">Valid from<input type="date" value={edit.validFrom ?? ''} onChange={e => setEdit({ ...edit, validFrom: e.target.value || null })} /></label>
            <label className="field">Valid until<input type="date" value={edit.validTo ?? ''} onChange={e => setEdit({ ...edit, validTo: e.target.value || null })} /></label>
            <div className="row"><Switch checked={edit.newCustomersOnly} onChange={v => setEdit({ ...edit, newCustomersOnly: v })} /> New customers only (signup)</div>
            <div className="row"><Switch checked={edit.active} onChange={v => setEdit({ ...edit, active: v })} /> Active</div>
            <div className="full small muted">Share link: <span className="mono">{location.origin}/signup?coupon={edit.code}</span>
              <button type="button" className="icon-btn" onClick={() => navigator.clipboard?.writeText(`${location.origin}/signup?coupon=${edit.code}`).then(() => toast('Link copied'))}><Copy size={14} /></button></div>
          </div>
        </Modal>
      )}
      {usage && (
        <Modal title={`${usage.c.code} — redemptions`} onClose={() => setUsage(null)} footer={<button className="btn" onClick={() => setUsage(null)}>Close</button>}>
          {usage.rows.length ? (
            <table className="tbl"><thead><tr><th>Customer</th><th>Plan</th><th className="right">Discount/mo</th><th>Months</th><th>Date</th></tr></thead>
              <tbody>{usage.rows.map(r => <tr key={String(r.id)}><td><b>{String(r.tenant_name ?? r.tenant_id)}</b></td><td>{String(r.plan ?? '')}</td>
                <td className="right mono">{money(Number(r.discount_amount))}</td><td>{r.months ? String(r.months) : 'Forever'}</td><td className="small">{fmtDate(String(r.redeemed_at))}</td></tr>)}</tbody></table>
          ) : <Empty text="Not used yet." />}
        </Modal>
      )}
    </>
  )
}
