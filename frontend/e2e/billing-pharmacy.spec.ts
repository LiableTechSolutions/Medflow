import { expect, test } from '@playwright/test'
import { api, modal, newPatient, pickPatient, signIn, toast, USERS } from './helpers'

test('billing: invoice from the price list, then a payment clears the balance', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  const p = await newPatient(a, 'E2E Bill')
  await page.goto('/app/billing')
  await page.getByRole('button', { name: 'New invoice' }).click()
  const m = modal(page)
  await pickPatient(m, p.fullName)
  await m.locator('button.btn.secondary.sm', { hasText: '·' }).first().click() // first service on the price list
  await expect(m.locator('table.tbl tbody tr')).toHaveCount(1)
  await m.getByRole('button', { name: 'Create invoice' }).click()
  await expect(toast(page)).toContainText(/Invoice INV-\S+ created/)

  const inv = (await a.get('/invoices')).find((i: { patientId: number }) => i.patientId === p.id)
  expect(inv.status).toBe('UNPAID')
  // The new invoice opens straight away.
  await expect(modal(page)).toContainText(`Invoice ${inv.invoiceNo}`)
  await modal(page).getByRole('button', { name: 'Record payment' }).click()
  await expect(toast(page)).toContainText('Payment recorded')
  await expect(modal(page)).toContainText('Paid')
  expect((await a.get(`/invoices/${inv.id}`)).invoice.status).toBe('PAID')
})

test('pharmacy: counter sale reduces stock and records the sale', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.pharmacy))
  const units = async () => (await a.get('/inventory')).filter((i: { sku: string }) => i.sku === 'MED-0001').reduce((s: number, i: { qty: number }) => s + i.qty, 0)
  const before = await units()
  await page.goto('/app/pharmacy?tab=pos')
  await page.getByLabel('Search medicine').fill('Paracetamol')
  await page.getByLabel('Search medicine').press('Enter')
  await expect(page.locator('.card', { hasText: 'Bill' }).locator('tbody tr')).toHaveCount(1)
  await page.getByLabel('Customer name').fill('E2E counter customer')
  await page.locator('.seg button', { hasText: 'UPI' }).click()
  await page.keyboard.press('F4')
  await expect(page.locator('.modal')).toContainText(/Bill PH-\S+ saved/)
  expect(await units()).toBe(before - 1)
})
