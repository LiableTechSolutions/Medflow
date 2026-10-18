import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { api, modal, PASSWORD, signIn, toast, uniq, USERS } from './helpers'

test('import: OT procedures from a CSV are checked, then imported', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  const code = 'E2E-' + uniq().toUpperCase()
  await page.goto('/app/data')
  await page.locator('button.card', { hasText: 'OT procedures & rates' }).click()
  const csv = `Procedure code,Procedure name,Specialty,Duration,OT charges,Surgeon fee\n${code},Test excision,General Surgery,30,2000,3000\n`
  await page.locator('input[type=file]').setInputFiles({ name: 'procedures.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await expect(toast(page)).toContainText('Read 1 rows from procedures.csv')
  await page.getByRole('button', { name: /Check 1 rows/ }).click()
  await expect(page.locator('.alert', { hasText: 'Check result' })).toContainText('1 to add')
  await page.getByRole('button', { name: /Import 1 rows/ }).click()
  await expect(toast(page)).toContainText('Imported: 1 added, 0 updated')
  const proc = (await a.get('/ot/procedures')).find((p: { code: string }) => p.code === code)
  expect(proc.surgeonFee).toBe(3000)
})

test('export: patients download as an Excel file', async ({ page, context, request }) => {
  await signIn(context, request, USERS.admin)
  await page.goto('/app/data')
  await page.locator('button.card', { hasText: 'Patients' }).first().click()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export Excel' }).click()])
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/)
  // Let the download finish (and check it is a real workbook) before the test ends.
  const saved = await file.path()
  const bytes = readFileSync(saved)
  expect(bytes.subarray(0, 2).toString()).toBe('PK') // .xlsx files are zip archives
  await expect(toast(page)).toContainText(/Exported \d+ patients/)
})

test('website: the page publishes', async ({ page, context, request }) => {
  await signIn(context, request, USERS.admin)
  await page.goto('/app/website')
  await page.getByRole('button', { name: 'Publish' }).click()
  await expect(toast(page)).toContainText('Published — live on your website')
})

test('settings: invite a user, who can then sign in with the one-time password', async ({ page, context, request, browser }) => {
  await signIn(context, request, USERS.admin)
  const email = `e2e.${uniq()}@example.com`
  await page.goto('/app/settings')
  await page.locator('main .tabs > .tab', { hasText: 'Users' }).click()
  await page.getByRole('button', { name: 'Invite user' }).click()
  const m = modal(page)
  await m.locator('label:has-text("Full name") input').fill('E2E Nurse')
  await m.locator('label:has-text("Email") input').fill(email)
  await m.locator('label:has-text("Primary role") select').selectOption('NURSE')
  await m.getByRole('button', { name: 'Create user' }).click()
  const created = modal(page)
  await expect(created).toContainText('User created')
  const temp = (await created.locator('.row', { hasText: 'Temporary password' }).locator('b.mono').textContent())!.trim()

  const fresh = await browser.newPage()
  await fresh.goto('/login')
  await fresh.locator('input[autocomplete=username]').fill(email)
  await fresh.locator('input[type=password]').fill(temp)
  await fresh.getByRole('button', { name: 'Sign in' }).click()
  // A temporary password must be replaced before the app opens.
  await expect(fresh.getByText('Choose your own password')).toBeVisible()
  await fresh.locator('label:has-text("Current password") input').fill(temp)
  await fresh.locator('label:has-text("New password") input').first().fill('NursePass1')
  await fresh.locator('label:has-text("Confirm new password") input').fill('NursePass1')
  await fresh.getByRole('button', { name: 'Save and continue' }).click()
  await expect(fresh).toHaveURL(/\/app$/)
  await expect(fresh.locator('aside.side nav')).toContainText('In-patients')
  await fresh.close()
})

test('settings: print template saves', async ({ page, context, request }) => {
  await signIn(context, request, USERS.admin)
  await page.goto('/app/settings')
  await page.locator('main .tabs > .tab', { hasText: 'Print templates' }).click()
  await page.getByRole('button', { name: 'Save template' }).click()
  await expect(toast(page)).toContainText('Print template saved')
})

test('signup: a new clinic creates its own workspace and lands in it', async ({ page }) => {
  const org = 'E2E Clinic ' + uniq()
  await page.goto('/signup')
  await page.getByRole('button', { name: /Solo doctor/ }).click()
  await page.getByRole('button', { name: /Continue/ }).click()
  await page.getByRole('button', { name: /Continue/ }).click()
  await page.locator('label:has-text("Organisation name") input').fill(org)
  await expect(page.getByText(/is available/)).toBeVisible()
  await page.getByRole('button', { name: /Continue/ }).click()
  await page.locator('label:has-text("Your full name") input').fill('E2E Owner')
  await page.locator('label:has-text("Work email") input').fill(`owner.${uniq()}@example.com`)
  await page.locator('label:has-text("Create password") input').fill(PASSWORD + '!x')
  await page.locator('input[type=checkbox]').check()
  await page.getByRole('button', { name: /Create my workspace/ }).click()
  await expect(page).toHaveURL(/\/app\?welcome=1/)
  await expect(page.locator('.side-brand')).toContainText(org)
})

test('vendor console: create a customer workspace and open it', async ({ page, context, request }) => {
  await signIn(context, request, USERS.superadmin)
  const name = 'E2E Hospital ' + uniq()
  await page.goto('/platform/customers')
  await page.getByRole('button', { name: 'New customer' }).click()
  const m = modal(page)
  await m.locator('label:has-text("Organisation name") input').fill(name)
  await m.locator('label:has-text("Admin email") input').fill(`admin.${uniq()}@example.com`)
  await expect(m.getByText(/available/)).toBeVisible()
  await m.getByRole('button', { name: 'Create workspace' }).click()
  await expect(modal(page)).toContainText('Workspace ready')
  await modal(page).getByRole('button', { name: 'Open customer' }).click()
  await expect(page).toHaveURL(/\/platform\/customers\/.+/)
  await expect(page.locator('main')).toContainText(name)
})

test('vendor console: create a coupon', async ({ page, context, request }) => {
  await signIn(context, request, USERS.superadmin)
  await page.goto('/platform/coupons')
  await page.getByRole('button', { name: 'New coupon' }).click()
  const m = modal(page)
  const code = (await m.locator('label:has-text("Code") input').inputValue()).trim()
  await m.locator('label:has-text("Description") input').fill('E2E test coupon')
  await m.getByRole('button', { name: 'Save coupon' }).click()
  await expect(toast(page)).toContainText('Coupon saved')
  await expect(page.locator('main')).toContainText(code)
})
