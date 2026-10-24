import { expect, Page, test } from '@playwright/test'
import { api, modal, newPatient, signIn, USERS } from './helpers'

/**
 * Every screen at every common screen width: phones (320 / 375 / 414), tablet (768), small laptop (1024), desktop (1440).
 * Nothing may stick out sideways — not the page, not an open dialog, not a dialog's buttons.
 */
const WIDTHS = [320, 375, 414, 768, 1024, 1440]
const SCREENS = ['/app', '/app/patients', '/app/appointments', '/app/queue', '/app/opd', '/app/billing', '/app/reports', '/app/data',
  '/app/ipd', '/app/ot', '/app/crm', '/app/hr', '/app/insurance', '/app/ai', '/app/whatsapp', '/app/lab', '/app/website',
  '/app/marketplace', '/app/settings', ...['overview', 'pos', 'rx', 'orders', 'inventory', 'purchase', 'suppliers', 'returns', 'customers', 'count', 'sales', 'ledger', 'reports'].map(t => '/app/pharmacy?tab=' + t)]
const PUBLIC = ['/', '/login', '/site', '/signup']

test.beforeEach(async ({ context }) => {
  await context.route(/https:\/\/(wa\.me|web\.whatsapp\.com|api\.whatsapp\.com)\/.*/, r => r.fulfill({ contentType: 'text/html', body: '<p>WhatsApp (test stub)</p>' }))
})

/** How far the page (and any open dialog) reaches past the right edge of the screen. */
async function overflow(page: Page) {
  return page.evaluate(() => {
    const W = window.innerWidth
    const out: string[] = []
    const page = document.documentElement.scrollWidth - W
    if (page > 1) out.push(`page +${page}px`)
    document.querySelectorAll('.modal, .modal .modal-foot, .modal footer').forEach(m => {
      const r = m.getBoundingClientRect()
      if (r.right > W + 1 || r.left < -1) out.push(`dialog "${(m.querySelector('h2,h3,.modal-head')?.textContent ?? '').trim().slice(0, 30)}" ${Math.round(r.left)}…${Math.round(r.right)}px`)
    })
    return out
  })
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(200)
}

for (const width of WIDTHS) {
  test(`${width}px wide: every screen and tab fits`, async ({ page, context, request }) => {
    test.setTimeout(300_000)
    await page.setViewportSize({ width, height: width < 768 ? 800 : 900 })
    const problems: string[] = []
    for (const p of PUBLIC) {
      await page.goto(p); await settle(page)
      for (const o of await overflow(page)) problems.push(`${p}: ${o}`)
    }
    await signIn(context, request, USERS.admin)
    for (const p of SCREENS) {
      await page.goto(p); await settle(page)
      for (const o of await overflow(page)) problems.push(`${p}: ${o}`)
      const tabs = page.locator('main .tabs > button.tab')
      for (let i = 0; i < await tabs.count(); i++) {
        await tabs.nth(i).click(); await settle(page)
        for (const o of await overflow(page)) problems.push(`${p} tab "${(await tabs.nth(i).innerText()).trim()}": ${o}`)
      }
    }
    expect([...new Set(problems)], [...new Set(problems)].join('\n')).toEqual([])
  })
}

for (const width of [320, 375, 768]) {
  test(`${width}px wide: common dialogs fit (register, invoice, WhatsApp, print templates)`, async ({ page, context, request }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width, height: 800 })
    const a = api(request, await signIn(context, request, USERS.admin))
    const problems: string[] = []
    const check = async (what: string) => { for (const o of await overflow(page)) problems.push(`${what}: ${o}`) }
    await page.goto('/app/patients')
    await page.getByRole('button', { name: 'Register patient' }).click(); await settle(page); await check('Register patient')
    await page.keyboard.press('Escape')
    await page.goto('/app/billing')
    await page.getByRole('button', { name: 'New invoice' }).click(); await settle(page); await check('New invoice')
    const p = await newPatient(a, 'E2E Resp')
    const inv = await a.post('/invoices', { patientId: p.id, items: [{ description: 'Consultation', qty: 1, unitPrice: 300 }], discount: 0 })
    await page.goto('/app/billing?invoice=' + (inv.invoice ?? inv).id); await settle(page); await check('Invoice view')
    await modal(page).getByRole('button', { name: 'WhatsApp', exact: true }).click(); await settle(page); await check('WhatsApp dialog')
    expect(problems, problems.join('\n')).toEqual([])
  })
}

test('phone: send the bill on WhatsApp (with the PDF) and print it', async ({ page, context, request }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  const a = api(request, await signIn(context, request, USERS.pharmacy))
  const admin = api(request, (await request.post('/api/v1/auth/login', { data: { email: USERS.admin, password: process.env.MEDFLOW_DEMO_PASSWORD ?? 'medflow123' } }).then(r => r.json())).token)
  await admin.put('/whatsapp/settings', { mode: 'LINK', linkTarget: 'AUTO' })
  await admin.put('/payments/settings', { upiId: 'clinic@upi', upiName: 'E2E Clinic' })
  await page.goto('/app/pharmacy?tab=pos')
  await page.getByLabel('Search medicine').fill('Paracetamol')
  await page.getByLabel('Search medicine').press('Enter')
  await expect(page.locator('.card', { hasText: 'Bill' }).locator('tbody tr')).toHaveCount(1)
  await page.getByLabel('Customer mobile').fill('9822055555')
  await page.getByLabel('Customer name').fill('E2E Phone Credit')
  await page.locator('.seg button', { hasText: 'Credit' }).click()
  await page.getByRole('button', { name: /Save bill/ }).click()
  const done = modal(page)
  await expect(done).toContainText(/Bill PH-\S+ saved/)
  expect(await overflow(page), 'bill-saved dialog fits').toEqual([])
  // Every action is reachable on the phone.
  for (const b of ['PDF', 'Email', 'UPI QR', 'Print', 'WhatsApp bill']) await expect(done.getByRole('button', { name: b, exact: true })).toBeVisible()
  // Print: the bill with the scan-to-pay QR.
  await done.getByRole('button', { name: 'Print', exact: true }).click()
  await expect(page.locator('#print-root img[alt="UPI QR"]')).toHaveCount(1)
  // WhatsApp: opens with the message, and saves the printed bill to attach.
  await done.getByRole('button', { name: 'WhatsApp bill' }).click()
  const wa = modal(page)
  expect(await overflow(page), 'WhatsApp dialog fits').toEqual([])
  await expect(wa.getByText('Save the printed bill')).toBeVisible()
  const dl = page.waitForEvent('download')
  const [popup] = await Promise.all([page.waitForEvent('popup'), wa.getByRole('button', { name: 'Open in WhatsApp' }).click()])
  await popup.waitForURL(/wa\.me\/919822055555/)
  expect((await dl).suggestedFilename()).toMatch(/^PH-.*\.pdf$/)
  await popup.close()
  void a
})
