import { expect, test } from '@playwright/test'
import { api, apiToken, modal, randomMobile, signIn, toast, uniq, USERS } from './helpers'

test('password: admin resets a user, who must choose a new password at sign-in', async ({ page, context, request, browser }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  const email = `e2e.reset.${uniq()}@example.com`
  await a.post('/users', { fullName: 'E2E Reset', email, role: 'RECEPTION', extraRoles: [], doctorId: null })

  await page.goto('/app/settings')
  await page.locator('main .tabs > .tab', { hasText: 'Users' }).click()
  page.once('dialog', d => d.accept())
  await page.locator('tr', { hasText: email }).getByRole('button', { name: 'Reset password' }).click()
  const m = modal(page)
  await expect(m).toContainText('Password reset')
  const temp = (await m.locator('.row', { hasText: 'Temporary password' }).locator('b').textContent())!.trim()

  const fresh = await browser.newPage()
  await fresh.goto('/login')
  await fresh.locator('input[autocomplete=username]').fill(email)
  await fresh.locator('input[type=password]').fill(temp)
  await fresh.getByRole('button', { name: 'Sign in' }).click()
  await expect(fresh.getByText('Choose your own password')).toBeVisible()
  await fresh.locator('label:has-text("Current password") input').fill(temp)
  await fresh.locator('label:has-text("New password") input').first().fill('E2eNewPass1')
  await fresh.locator('label:has-text("Confirm new password") input').fill('E2eNewPass1')
  await fresh.getByRole('button', { name: 'Save and continue' }).click()
  await expect(fresh.locator('aside.side nav')).toBeVisible()
  await fresh.close()
})

test('password: any user changes their own password from the top bar', async ({ request, browser }) => {
  const a = api(request, await apiToken(request, USERS.admin))
  const email = `e2e.self.${uniq()}@example.com`
  const r = await a.post('/users', { fullName: 'E2E Self', email, role: 'RECEPTION', extraRoles: [], doctorId: null })
  // First sign-in with the temporary password requires a change; do that through the API, then change again in the UI.
  const login = await request.post('/api/v1/auth/login', { data: { email, password: r.tempPassword } })
  const token = (await login.json()).token
  await request.post('/api/v1/auth/password', { headers: { Authorization: 'Bearer ' + token }, data: { currentPassword: r.tempPassword, newPassword: 'FirstPass1' } })
  const ctx = await browser.newContext()
  await ctx.addInitScript(t => { localStorage.setItem('medflow.token', t); localStorage.setItem('medflow.locale', 'en') }, token)
  const page = await ctx.newPage()
  await page.goto('/app')
  await page.getByTitle('Change password').click()
  const m = modal(page)
  await m.locator('label:has-text("Current password") input').fill('FirstPass1')
  await m.locator('label:has-text("New password") input').first().fill('SecondPass2')
  await m.locator('label:has-text("Confirm new password") input').fill('SecondPass2')
  await m.getByRole('button', { name: 'Change password' }).click()
  await expect(toast(page)).toContainText('Password changed')
  const check = await request.post('/api/v1/auth/login', { data: { email, password: 'SecondPass2' } })
  expect(check.ok()).toBeTruthy()
  await ctx.close()
})

test.beforeEach(async ({ context }) => {
  await context.route(/https:\/\/(wa\.me|web\.whatsapp\.com|api\.whatsapp\.com)\/.*/, r => r.fulfill({ contentType: 'text/html', body: '<p>WhatsApp (test stub)</p>' }))
})

test('whatsapp: patient record opens WhatsApp with the number and message filled in', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  await a.put('/whatsapp/settings', { mode: 'LINK', linkTarget: 'AUTO' })
  const phone = randomMobile()
  const p = await a.post('/patients', { fullName: 'E2E WhatsApp ' + uniq(), phone, gender: 'F', age: 30 })
  await page.goto('/app/patients/' + p.id)
  await expect(page.getByRole('heading', { name: p.fullName })).toBeVisible()
  await page.getByRole('button', { name: 'WhatsApp', exact: true }).click()
  const m = modal(page)
  await expect(m.locator('label:has-text("Mobile number") input')).toHaveValue(phone)
  await m.locator('textarea').fill('Your follow-up is due next week.')
  const [popup] = await Promise.all([page.waitForEvent('popup'), m.getByRole('button', { name: 'Open in WhatsApp' }).click()])
  await popup.waitForURL(/wa\.me\//)
  expect(popup.url()).toContain('wa.me/91' + phone)
  await popup.close()
  await expect(toast(page)).toContainText('WhatsApp opened')
  await expect.poll(async () => (await a.get('/whatsapp/messages?patientId=' + p.id)).length).toBe(1)
})

test('whatsapp: send to a number that is not saved anywhere', async ({ page, context, request }) => {
  await api(request, await apiToken(request, USERS.admin)).put('/whatsapp/settings', { mode: 'LINK', linkTarget: 'AUTO' })
  await signIn(context, request, USERS.desk)
  await page.goto('/app')
  await page.getByTitle('Send WhatsApp to any number').click()
  const m = modal(page)
  await m.locator('label:has-text("Mobile number") input').fill('98220 12345')
  const [popup] = await Promise.all([page.waitForEvent('popup'), m.getByRole('button', { name: 'Open in WhatsApp' }).click()])
  await popup.waitForURL(/wa\.me\//)
  expect(popup.url()).toContain('wa.me/919822012345')
  await popup.close()
})
