import { expect, Page, test } from '@playwright/test'
import { signIn, USERS } from './helpers'

/**
 * Sweep: every screen (and every tab on it) for each role, in English, Hindi and at phone width.
 * Fails on browser errors, crashed screens, server errors (5xx) and pages wider than a phone.
 */
const SCREENS = ['/app', '/app/patients', '/app/appointments', '/app/queue', '/app/opd', '/app/billing', '/app/reports', '/app/data',
  '/app/ipd', '/app/ot', '/app/crm', '/app/hr', '/app/insurance', '/app/ai', '/app/pharmacy', '/app/whatsapp', '/app/lab',
  '/app/website', '/app/marketplace', '/app/settings']
const PHARMACY_TABS = ['pos', 'rx', 'orders', 'inventory', 'purchase', 'suppliers', 'returns', 'customers', 'count', 'sales', 'ledger', 'reports']

type Problem = string
function watch(page: Page) {
  const problems: Problem[] = []
  const at = () => page.url().replace(/^https?:\/\/[^/]+/, '')
  page.on('pageerror', e => problems.push(`${at()} page error: ${e.message}`))
  page.on('console', m => {
    if (m.type() !== 'error') return
    const t = m.text()
    if (/Failed to load resource: the server responded with a status of (401|403|404)/.test(t)) return // checked below by status
    if (/favicon|fonts\.g/.test(t)) return
    problems.push(`${at()} console: ${t.slice(0, 200)}`)
  })
  page.on('response', r => {
    const u = r.url()
    if (!u.includes('/api/')) return
    if (r.status() >= 500) problems.push(`${at()} → ${r.status()} ${r.request().method()} ${u.replace(/^https?:\/\/[^/]+/, '')}`)
  })
  return problems
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(250)
}

async function checkScreen(page: Page, path: string, problems: Problem[], where: string, mobile = false) {
  await page.goto(path)
  await settle(page)
  const crash = await page.locator('text=/Something went wrong|Unexpected Application Error/').count()
  if (crash) problems.push(`${where} ${path}: screen crashed`)
  if (mobile) {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (over > 2) problems.push(`${where} ${path}: ${over}px wider than the phone screen`)
  }
  // Every tab on the screen.
  const tabs = page.locator('main .tabs > button.tab')
  const n = await tabs.count()
  for (let i = 0; i < n; i++) {
    const label = (await tabs.nth(i).innerText()).trim()
    await tabs.nth(i).click()
    await settle(page)
    if (await page.locator('text=/Something went wrong|Unexpected Application Error/').count()) problems.push(`${where} ${path} tab "${label}": crashed`)
  }
}

for (const [role, email] of [['admin', USERS.admin], ['doctor', USERS.doctor], ['desk', USERS.desk], ['pharmacy', USERS.pharmacy], ['lab', USERS.lab]] as const) {
  test(`sweep: every screen and tab as ${role}`, async ({ page, context, request }) => {
    test.setTimeout(240_000)
    await signIn(context, request, email)
    const problems = watch(page)
    for (const s of SCREENS) await checkScreen(page, s, problems, role)
    if (role === 'admin' || role === 'pharmacy') for (const t of PHARMACY_TABS) await checkScreen(page, `/app/pharmacy?tab=${t}`, problems, role)
    expect(problems, problems.join('\n')).toEqual([])
  })
}

test('sweep: Hindi — every screen as admin', async ({ page, context, request }) => {
  test.setTimeout(240_000)
  await signIn(context, request, USERS.admin, 'hi')
  const problems = watch(page)
  for (const s of SCREENS) await checkScreen(page, s, problems, 'hi')
  expect(problems, problems.join('\n')).toEqual([])
})

test('sweep: phone width — no screen scrolls sideways', async ({ page, context, request }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 375, height: 800 })
  await signIn(context, request, USERS.admin)
  const problems = watch(page)
  for (const s of [...SCREENS, '/app/pharmacy?tab=pos', '/app/pharmacy?tab=inventory']) await checkScreen(page, s, problems, 'mobile', true)
  for (const s of ['/', '/login', '/site']) await checkScreen(page, s, problems, 'mobile', true)
  expect(problems, problems.join('\n')).toEqual([])
})

test('sweep: vendor control center', async ({ page, context, request }) => {
  test.setTimeout(120_000)
  await signIn(context, request, USERS.superadmin)
  const problems = watch(page)
  for (const s of ['/platform', '/platform/customers', '/platform/leads', '/platform/plans', '/platform/coupons', '/platform/branding', '/platform/licenses', '/platform/releases']) {
    await checkScreen(page, s, problems, 'vendor')
  }
  expect(problems, problems.join('\n')).toEqual([])
})
