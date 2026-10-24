import { createHmac } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { api, modal, newPatient, pickPatient, signIn, toast, USERS } from './helpers'

/** RFC 6238 code for a base32 secret (what an authenticator app shows). */
function totp(secret: string, at = Date.now()) {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const c of secret.replace(/=+$/, '').toUpperCase()) bits += alpha.indexOf(c).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map(b => parseInt(b, 2)))
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(at / 30000)))
  const h = createHmac('sha1', key).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

test('notifications bell opens the list', async ({ page, context, request }) => {
  await signIn(context, request, USERS.admin)
  await page.goto('/app')
  await page.getByRole('button', { name: /Notifications \(\d+ new\)/ }).click()
  await expect(page.getByRole('dialog', { name: 'Notifications' })).toBeVisible()
})

test('settings: Email & SMS, Payments, Developers and Audit log tabs', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  await page.goto('/app/settings')
  await page.getByRole('button', { name: 'Email & SMS', exact: true }).click()
  await expect(page.getByText('Email (SMTP)')).toBeVisible()
  await page.getByRole('button', { name: 'Payments', exact: true }).click()
  await expect(page.getByText('UPI', { exact: false }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Developers', exact: true }).click()
  await expect(page.getByText('API keys').first()).toBeVisible()
  // A change made just now shows in the audit log.
  const p = await newPatient(a, 'E2E Audit')
  await page.getByRole('button', { name: 'Audit log', exact: true }).click()
  await expect(page.getByText('Audit log — every change')).toBeVisible()
  const rows = await a.get(`/audit?from=${new Date().toLocaleDateString('en-CA')}&to=${new Date().toLocaleDateString('en-CA')}&entity=patients&entityId=${p.id}`)
  expect(rows.length).toBeGreaterThan(0)
})

test('patient files: upload and list a document', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  const p = await newPatient(a, 'E2E Files')
  await page.goto(`/app/patients/${p.id}`)
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await page.getByLabel('Add file').setInputFiles({ name: 'report.txt', mimeType: 'text/plain', buffer: Buffer.from('Blood report OK') })
  await expect(toast(page)).toContainText('File added')
  await expect(page.getByRole('link', { name: 'report.txt' })).toBeVisible()
  expect((await a.get(`/attachments?entity=patient&entityId=${p.id}`)).length).toBe(1)
})

test('invoice: PDF download and UPI QR for the balance', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  await a.put('/payments/settings', { upiId: 'clinic@upi', upiName: 'E2E Clinic' })
  const p = await newPatient(a, 'E2E Upi')
  await page.goto('/app/billing')
  await page.getByRole('button', { name: 'New invoice' }).click()
  const m = modal(page)
  await pickPatient(m, p.fullName)
  await m.locator('button.btn.secondary.sm', { hasText: '·' }).first().click()
  await m.getByRole('button', { name: 'Create invoice' }).click()
  await expect(modal(page)).toContainText(/Invoice INV-/)
  const dl = page.waitForEvent('download')
  await modal(page).getByRole('button', { name: 'PDF', exact: true }).click()
  expect((await dl).suggestedFilename()).toMatch(/^INV-.*\.pdf$/)
  await modal(page).getByRole('button', { name: 'UPI QR' }).click()
  await expect(modal(page)).toContainText('Scan with any UPI app')
  await expect(modal(page).locator('canvas, img, svg').first()).toBeVisible()
})

test('two-step login: switch on with an authenticator code, then off', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.lab))
  await page.goto('/app')
  await page.getByRole('button', { name: 'Two-step login' }).click()
  await modal(page).getByRole('button', { name: 'Set up' }).click()
  const secret = (await modal(page).locator('code').first().innerText()).trim()
  await modal(page).getByPlaceholder('123456').fill(totp(secret))
  await modal(page).getByRole('button', { name: 'Switch on' }).click()
  await expect(modal(page)).toContainText('backup codes')
  await expect(modal(page).locator('code')).toHaveCount(8)
  expect((await a.get('/auth/mfa')).enabled).toBe(true)
  // Sign-in now asks for the code.
  const r = await request.post('/api/v1/auth/login', { data: { email: USERS.lab, password: process.env.MEDFLOW_DEMO_PASSWORD ?? 'medflow123' } })
  expect((await r.json()).mfaRequired).toBe(true)
  await a.post('/auth/mfa/disable', { code: totp(secret) })
  expect((await a.get('/auth/mfa')).enabled).toBe(false)
})
