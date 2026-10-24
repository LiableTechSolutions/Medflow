import { expect, test } from '@playwright/test'
import { api, apiToken, PASSWORD, signIn, toast, uniq, USERS } from './helpers'

test.beforeEach(async ({ context }) => {
  // Never reach the real WhatsApp site from tests.
  await context.route(/https:\/\/(wa\.me|web\.whatsapp\.com|api\.whatsapp\.com)\/.*/, r => r.fulfill({ contentType: 'text/html', body: '<p>WhatsApp (test stub)</p>' }))
})

test('whatsapp module: has its own menu item and pages', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  await a.put('/whatsapp/settings', { mode: 'LINK', linkTarget: 'AUTO' })
  await page.goto('/app')
  await page.locator('aside.side nav').getByRole('link', { name: 'WhatsApp' }).click()
  await expect(page).toHaveURL(/\/app\/whatsapp/)
  for (const tab of ['Send', 'Messages', 'Templates', 'Connection']) await expect(page.locator('main .tabs > .tab', { hasText: tab })).toBeVisible()
})

test('whatsapp module: a list of numbers gets one ready message each (click to send)', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  await a.put('/whatsapp/settings', { mode: 'LINK', linkTarget: 'AUTO' })
  await page.goto('/app/whatsapp?tab=send')
  await page.locator('label:has-text("Paste numbers") textarea').fill('Asha Patil, 98765 43210\n9822012345\nnot a number')
  await page.getByRole('button', { name: 'Add to list' }).click()
  await expect(toast(page)).toContainText('Added 2 numbers')
  await page.locator('label:has-text("Message") textarea').last().fill('Hello {name}, your medicines are ready.')
  await page.getByRole('button', { name: 'Prepare messages' }).click()
  await expect(page.getByText('2 messages ready.')).toBeVisible()
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Open in WhatsApp' }).first().click()])
  await popup.waitForURL(/wa\.me\//)
  expect(decodeURIComponent(popup.url())).toContain('Hello Asha Patil, your medicines are ready.')
  await popup.close()
  await expect(page.getByRole('button', { name: 'Opened' })).toBeVisible()
})

test('whatsapp module: switched off → buttons disappear', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  await a.put('/modules/WAP', { enabled: false })
  try {
    const p = (await a.get('/patients?q='))[0]
    await page.goto('/app/patients/' + p.id)
    await expect(page.getByRole('heading', { name: p.fullName })).toBeVisible()
    await expect(page.getByRole('button', { name: 'WhatsApp', exact: true })).toHaveCount(0)
    await expect(page.getByTitle('Send WhatsApp to any number')).toHaveCount(0)
    await expect(page.locator('aside.side nav').getByRole('link', { name: 'WhatsApp' })).toHaveCount(0)
  } finally {
    await a.put('/modules/WAP', { enabled: true })
  }
})

test('pharmacy: its own menu section; each item opens its part', async ({ page, context, request }) => {
  await signIn(context, request, USERS.pharmacy)
  await page.goto('/app')
  const nav = page.locator('aside.side nav')
  for (const [item, heading] of [['New sale (billing)', 'New sale'], ['Medicines & stock', 'Medicines & stock'], ['Purchases', 'Purchases'],
    ['Sales history', 'Sales history'], ['Pharmacy reports', 'Pharmacy reports']]) {
    await nav.getByRole('link', { name: item }).click()
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
    await expect(nav.getByRole('link', { name: item })).toHaveClass(/active/)
  }
})

test('pharmacy reports: only pharmacy reports, downloadable as Excel', async ({ page, context, request }) => {
  await signIn(context, request, USERS.pharmacy)
  await page.goto('/app/pharmacy?tab=reports')
  const list = page.locator('.builder .card').first()
  await expect(list).toContainText('Daily sales summary')
  await expect(list).not.toContainText('Doctor performance')
  await list.getByRole('button', { name: 'Near-expiry & expired stock' }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()])
  expect(file.suggestedFilename()).toMatch(/^pharmacy-near-expiry_.*\.xlsx$/)
  await file.path()
})

test('pharmacy edition: a pharmacy-only workspace shows only pharmacy things', async ({ browser, request }) => {
  const sa = api(request, await apiToken(request, USERS.superadmin))
  const name = 'E2E Pharmacy ' + uniq()
  const email = `chemist.${uniq()}@example.com`
  await sa.post('/platform/tenants', { name, edition: 'PHARMACY', plan: 'SOLO', adminName: 'E2E Chemist', adminEmail: email, adminPassword: PASSWORD + 'Ph1' })
  const login = await request.post('/api/v1/auth/login', { data: { email, password: PASSWORD + 'Ph1' } })
  const token = (await login.json()).token
  const ctx = await browser.newContext()
  await ctx.addInitScript(t => { localStorage.setItem('medflow.token', t); localStorage.setItem('medflow.locale', 'en') }, token)
  const page = await ctx.newPage()
  await page.goto('/app')
  const nav = page.locator('aside.side nav')
  await expect(nav.getByRole('link', { name: 'New sale (billing)' })).toBeVisible()
  await expect(nav.getByRole('link', { name: 'Customers', exact: true })).toBeVisible()
  for (const hidden of ['Appointments', 'OPD / EMR', 'Laboratory', 'Billing', 'Reports', 'Prescriptions to dispense', 'Queue TV board']) await expect(nav.getByRole('link', { name: hidden, exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'New sale' }).first()).toBeVisible() // pharmacy dashboard
  const reports = await (await request.get('/api/v1/reports', { headers: { Authorization: 'Bearer ' + token } })).json()
  expect(reports.length).toBeGreaterThan(5)
  expect(reports.every((r: { group: string }) => r.group === 'Pharmacy')).toBeTruthy()
  const blocked = await request.get('/api/v1/reports/doctor-performance', { headers: { Authorization: 'Bearer ' + token } })
  expect(blocked.status()).toBe(404)
  await ctx.close()
})

test('whatsapp: a pharmacist can message any number', async ({ page, context, request }) => {
  const a = api(request, await apiToken(request, USERS.admin))
  await a.put('/whatsapp/settings', { mode: 'LINK', linkTarget: 'AUTO' })
  await signIn(context, request, USERS.pharmacy)
  await page.goto('/app/whatsapp?tab=send')
  await page.locator('label:has-text("Mobile number") input').fill('9822012345')
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Open in WhatsApp' }).click()])
  await popup.waitForURL(/wa\.me\/919822012345/)
  await popup.close()
  await expect(toast(page)).toContainText('WhatsApp opened')
})
