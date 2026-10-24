import { expect, test } from '@playwright/test'
import { api, modal, newPatient, signIn, toast, uniq, USERS } from './helpers'

test.beforeEach(async ({ context }) => {
  await context.route(/https:\/\/(wa\.me|web\.whatsapp\.com|api\.whatsapp\.com)\/.*/, r => r.fulfill({ contentType: 'text/html', body: '<p>WhatsApp (test stub)</p>' }))
})

async function unpaidInvoice(a: ReturnType<typeof api>, prefix: string, amount = 750) {
  const p = await newPatient(a, prefix)
  const inv = await a.post('/invoices', { patientId: p.id, items: [{ description: 'Consultation', qty: 1, unitPrice: amount }], discount: 0 })
  return { p, inv: inv.invoice ?? inv }
}

test('registration: India +91 is chosen, foreign numbers keep their country code', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  await page.goto('/app/patients')
  await page.getByRole('button', { name: 'Register patient' }).click()
  const m = modal(page)
  await expect(m.getByLabel('Country code').first()).toHaveValue('IN')
  const name = 'E2E Dubai ' + uniq()
  await m.locator('label:has-text("Full name") input').fill(name)
  await m.getByLabel('Country code').first().selectOption('AE')
  await m.getByPlaceholder('9-digit mobile').fill('50 123 4567')
  await m.getByRole('button', { name: /^Register/ }).last().click()
  await expect(toast(page)).toBeVisible()
  const p = (await a.get('/patients?q=' + encodeURIComponent(name)))[0]
  expect(p.phone).toBe('+971501234567')
  // Opening the WhatsApp dialog for this patient keeps the UAE code.
  await page.goto('/app/patients/' + p.id)
  await page.getByRole('button', { name: 'WhatsApp', exact: true }).first().click()
  await expect(modal(page).getByLabel('Country code')).toHaveValue('AE')
  await expect(modal(page).locator('input[inputmode="tel"]')).toHaveValue('501234567')
})

test('printed invoice shows a UPI QR for the balance; a paid one does not', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  await a.put('/payments/settings', { upiId: 'clinic@upi', upiName: 'E2E Clinic' })
  const { inv } = await unpaidInvoice(a, 'E2E Print QR', 640)
  await page.goto('/app/billing?invoice=' + inv.id)
  await modal(page).getByRole('button', { name: 'Print' }).click()
  const root = page.locator('#print-root')
  await expect(root.locator('img[alt="UPI QR"]')).toHaveCount(1)
  await expect(root).toContainText('Scan & pay ₹640')
  // Pay in full → reprint has no QR.
  await modal(page).getByRole('button', { name: 'Record payment' }).click()
  await expect(toast(page)).toContainText('Payment recorded')
  await modal(page).getByRole('button', { name: 'Print' }).click()
  await expect(page.locator('#print-root')).toContainText('Receipt')
  await expect(page.locator('#print-root img[alt="UPI QR"]')).toHaveCount(0)
})

test('WhatsApp bill: message has the bill link, which opens with Pay by UPI and the PDF', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  await a.put('/whatsapp/settings', { mode: 'LINK', linkTarget: 'AUTO' })
  await a.put('/payments/settings', { upiId: 'clinic@upi', upiName: 'E2E Clinic' })
  const { inv } = await unpaidInvoice(a, 'E2E Bill Link', 420)
  await a.put(`/patients/${inv.patientId}`, { ...(await a.get(`/patients/${inv.patientId}`)), phone: '9822044444' }).catch(() => {})
  await page.goto('/app/billing?invoice=' + inv.id)
  await modal(page).getByRole('button', { name: 'WhatsApp' }).click()
  const wa = modal(page)
  await expect(wa.locator('textarea')).toHaveValue(/View your bill & pay by UPI: http\S+\/api\/v1\/public\/bill\/i\d+\.\S+/)
  const link = (await wa.locator('textarea').inputValue()).match(/(http\S+\/public\/bill\/\S+)/)![1]
  // The customer's page (no sign-in): pay button with the right amount, PDF download.
  const customer = await context.browser()!.newPage()
  await customer.goto(link)
  await expect(customer.getByRole('link', { name: 'Pay ₹420.00 with UPI' })).toHaveAttribute('href', /^upi:\/\/pay\?pa=clinic%40upi.*am=420\.00/)
  const pdf = await customer.request.get(await customer.getByRole('link', { name: 'Download bill (PDF)' }).getAttribute('href').then(h => new URL(h!, link).toString()))
  expect(pdf.headers()['content-type']).toContain('application/pdf')
  await customer.close()
  // Sending also saves the PDF for dropping into the chat.
  await expect(wa.getByText('Save the printed bill')).toBeVisible()
  const dl = page.waitForEvent('download')
  const [popup] = await Promise.all([page.waitForEvent('popup'), wa.getByRole('button', { name: 'Open in WhatsApp' }).click()])
  expect((await dl).suggestedFilename()).toBe(`${inv.invoiceNo}.pdf`)
  await popup.close()
})

test('a screen the role cannot use shows "No access" instead of failing', async ({ page, context, request }) => {
  await signIn(context, request, USERS.lab)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/app/hr')
  await expect(page.getByText('No access to this screen')).toBeVisible()
  await page.goto('/app/billing')
  await expect(page.getByText('No access to this screen')).toBeVisible()
  expect(errors).toEqual([])
})

test('phone width: account menu has password, two-step login and sign out', async ({ page, context, request }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await signIn(context, request, USERS.desk)
  await page.goto('/app')
  await page.getByRole('button', { name: 'Account menu' }).click()
  for (const item of ['Change password', 'Two-step login', 'Sign out']) await expect(page.getByRole('menuitem', { name: item })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Two-step login' }).click()
  await expect(modal(page)).toContainText('Two-step login')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(2)
})

test('pharmacy sale to a foreign customer keeps their country code, and finds them again by number', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.pharmacy))
  await page.goto('/app/pharmacy?tab=pos')
  await page.getByLabel('Search medicine').fill('Paracetamol')
  await page.getByLabel('Search medicine').press('Enter')
  await expect(page.locator('.card', { hasText: 'Bill' }).locator('tbody tr')).toHaveCount(1)
  const name = 'E2E Muscat ' + uniq()
  const local = '9' + String(Math.floor(1e6 + Math.random() * 9e6))
  const card = page.locator('.card', { hasText: 'Customer' }).last()
  await card.getByLabel('Country code').selectOption('OM')
  await page.getByLabel('Customer mobile').fill(local.slice(0, 4) + ' ' + local.slice(4))
  await page.getByLabel('Customer name').fill(name)
  await page.locator('.seg button', { hasText: 'UPI' }).click()
  await page.keyboard.press('F4')
  await expect(page.locator('.modal')).toContainText(/Bill PH-\S+ saved/)
  const today = new Date().toLocaleDateString('en-CA')
  const sale = (await a.get(`/pharmacy/sales?from=${today}&to=${today}`)).find((s: { customerName: string }) => s.customerName === name)
  expect(sale.customerPhone).toBe('+968' + local)
  // Same number again → the customer is recognised.
  await page.keyboard.press('Escape')
  await page.goto('/app/pharmacy?tab=pos')
  await page.locator('.card', { hasText: 'Customer' }).last().getByLabel('Country code').selectOption('OM')
  await page.getByLabel('Customer mobile').fill(local)
  await expect(page.getByLabel('Customer name')).toHaveValue(name)
})

test('pharmacy: typing the customer right after Enter is not pulled back into the medicine search', async ({ page, context, request }) => {
  await signIn(context, request, USERS.pharmacy)
  await page.goto('/app/pharmacy?tab=pos')
  // A code typed / scanned straight away (before or while stock loads) is looked up again on the server.
  await page.getByLabel('Search medicine').fill('Paracetamol')
  await page.getByLabel('Search medicine').press('Enter')
  await page.getByLabel('Customer mobile').click()
  await page.keyboard.type('9822033333', { delay: 30 })
  await expect(page.locator('.card', { hasText: 'Bill' }).locator('tbody tr')).toHaveCount(1)
  await expect(page.getByLabel('Customer mobile')).toHaveValue('9822033333')
  await expect(page.getByLabel('Search medicine')).toHaveValue('')
})
