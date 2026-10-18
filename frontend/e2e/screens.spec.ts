import { expect, Page, test } from '@playwright/test'
import { api, apiToken, signIn, USERS } from './helpers'

/**
 * Screen sweep: opens every screen (and every tab on it) and fails on crashes, console errors and failed API calls.
 * The same sweep runs for each role through the menu items that role can see, in Hindi, on the public pages and in the
 * vendor console — so a screen that is shown but broken, or shown to a role the server then refuses, is caught.
 */

/** Collects everything that went wrong while a page was open. */
function watch(page: Page) {
  const problems: string[] = []
  page.on('pageerror', e => problems.push('page crash: ' + e.message))
  page.on('console', m => {
    if (m.type() === 'error' && !/Failed to load resource|favicon|React Router Future Flag/.test(m.text())) problems.push('console error: ' + m.text().slice(0, 300))
  })
  page.on('response', r => {
    if (r.url().includes('/api/') && r.status() >= 400) problems.push(`API ${r.status()} ${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+/, '')}`)
  })
  return problems
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(250)
}

/** Open a screen, then click through each of its tabs (and report list entries), checking each state. */
async function sweep(page: Page, path: string, problems: string[], opts: { heading?: boolean } = {}) {
  await page.goto(path)
  await settle(page)
  if (opts.heading !== false) await expect(page.locator('.page-head h1').first(), `${path} has a title`).toBeVisible()
  const tabs = page.locator('main .tabs > .tab')
  const n = await tabs.count()
  for (let i = 0; i < n; i++) {
    await tabs.nth(i).click()
    await settle(page)
  }
  if (path.startsWith('/app/reports')) {
    const reports = page.locator('main button.nav-link')
    const r = await reports.count()
    for (let i = 0; i < r; i++) { await reports.nth(i).click(); await settle(page) }
  }
  return { path, tabs: n, problems: [...problems] }
}

let ids: { patient: number; encounter: number; admission: number; otCase: number }

test.beforeAll(async ({ request }) => {
  const a = api(request, await apiToken(request, USERS.admin))
  const patient = (await a.get('/patients'))[0].id
  const encounter = (await a.get('/encounters'))[0].id
  const admission = (await a.get('/ipd/admissions'))[0].id
  const cases = await a.get(`/ot/cases?from=2020-01-01&to=2100-01-01`)
  ids = { patient, encounter, admission, otCase: cases[0].id }
})

const ADMIN_SCREENS = () => [
  '/app', '/app/patients', `/app/patients/${ids.patient}`, '/app/appointments', '/app/queue', '/app/opd', `/app/opd/${ids.encounter}`,
  '/app/ipd', `/app/ipd/${ids.admission}`, '/app/ot', `/app/ot/${ids.otCase}`, '/app/lab', '/app/pharmacy', '/app/billing',
  '/app/insurance', '/app/reports', '/app/crm', '/app/website', '/app/ai', '/app/hr', '/app/data', '/app/marketplace', '/app/settings',
  // Pharmacy section (each menu item) and the WhatsApp module
  ...['pos', 'rx', 'orders', 'inventory', 'purchase', 'suppliers', 'returns', 'customers', 'count', 'sales', 'ledger', 'reports'].map(t => '/app/pharmacy?tab=' + t),
  '/app/whatsapp',
]

test.describe('Every screen — administrator', () => {
  test('all clinic screens and tabs open without errors', async ({ page, context, request }) => {
    test.setTimeout(240_000)
    await signIn(context, request, USERS.admin)
    const problems = watch(page)
    const visited: string[] = []
    for (const path of ADMIN_SCREENS()) {
      const before = problems.length
      const r = await sweep(page, path, problems)
      visited.push(`${path} (${r.tabs} tabs)`)
      expect.soft(problems.slice(before), `problems on ${path}`).toEqual([])
    }
    test.info().annotations.push({ type: 'screens', description: visited.join(', ') })
  })
})

test.describe('Every screen — each role, through its own menu', () => {
  for (const role of ['doctor', 'desk', 'pharmacy', 'lab'] as const) {
    test(`${role}: every menu item opens without errors or refused calls`, async ({ page, context, request }) => {
      test.setTimeout(180_000)
      await signIn(context, request, USERS[role])
      const problems = watch(page)
      await page.goto('/app')
      await settle(page)
      const links = await page.locator('aside.side nav a.nav-link[href^="/app"]').evaluateAll(as => as.map(a => a.getAttribute('href')!))
      expect(links.length).toBeGreaterThan(1)
      for (const href of links) {
        const before = problems.length
        await sweep(page, href, problems)
        expect.soft(problems.slice(before), `${role} on ${href}`).toEqual([])
      }
    })
  }
})

test.describe('Every screen — Hindi', () => {
  test('all clinic screens render in Hindi without crashes', async ({ page, context, request }) => {
    test.setTimeout(240_000)
    await signIn(context, request, USERS.admin, 'hi')
    const problems = watch(page)
    for (const path of ADMIN_SCREENS()) {
      const before = problems.length
      await sweep(page, path, problems)
      expect.soft(problems.slice(before), `problems on ${path} (Hindi)`).toEqual([])
    }
    await expect(page.locator('aside.side nav')).toContainText('सेटिंग्स')
  })
})

test.describe('Every screen — public pages', () => {
  for (const [path, check] of [
    ['/', 'One platform'], ['/login', 'Sign in'], ['/signup', 'free trial'], ['/site', 'Book'], ['/display/queue', 'NOW SERVING'],
  ] as const) {
    test(`${path} opens without errors`, async ({ page }) => {
      const problems = watch(page)
      await page.goto(path)
      await settle(page)
      await expect(page.locator('body')).toContainText(new RegExp(check, 'i'))
      expect(problems).toEqual([])
    })
  }
})

test.describe('Every screen — vendor Control Center', () => {
  test('all super-admin screens and tabs open without errors', async ({ page, context, request }) => {
    test.setTimeout(120_000)
    await signIn(context, request, USERS.superadmin)
    const problems = watch(page)
    for (const path of ['/platform', '/platform/customers', '/platform/customers/default', '/platform/leads', '/platform/plans', '/platform/coupons', '/platform/branding', '/platform/licenses']) {
      const before = problems.length
      await sweep(page, path, problems)
      expect.soft(problems.slice(before), `problems on ${path}`).toEqual([])
    }
  })
})
