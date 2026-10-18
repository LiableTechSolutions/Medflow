import { expect, test } from '@playwright/test'
import { api, modal, newPatient, pickPatient, signIn, toast, USERS } from './helpers'

test('lab: order → sample collected → result flagged HIGH → billed', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  const p = await newPatient(a, 'E2E Lab')
  await page.goto('/app/lab?tab=worklist')
  await page.getByRole('button', { name: 'New order' }).click()
  const m = modal(page)
  await pickPatient(m, p.fullName)
  await m.locator('label.card', { hasText: 'Total cholesterol' }).locator('input[type=checkbox]').check()
  await m.getByRole('button', { name: 'Create order' }).click()
  await expect(toast(page)).toContainText(/Order \S+ created/)

  const card = page.locator('.kan-card', { hasText: p.fullName })
  await card.getByRole('button', { name: 'Mark sample collected' }).click()
  await expect(card.getByRole('button', { name: 'Enter results' })).toBeVisible()
  await card.click()
  const r = modal(page)
  const row = r.locator('tbody tr', { hasText: 'Total cholesterol' })
  await row.locator('input').fill('250')
  await expect(row).toContainText('High')
  await r.getByRole('button', { name: 'Save results' }).click()
  await expect(toast(page)).toContainText('Results saved and flagged')
  await r.getByRole('button', { name: 'Bill this order' }).click()
  await expect(toast(page)).toContainText('Invoice created in Billing')

  const order = (await a.get(`/lab/orders?patientId=${p.id}`))[0]
  expect(order.items[0].flag).toBe('HIGH')
  expect(order.invoiceId).toBeTruthy()
})

test('IPD: admit → chart note → extra charge → discharge with final bill', async ({ page, context, request }) => {
  test.setTimeout(60_000)
  const a = api(request, await signIn(context, request, USERS.admin))
  const p = await newPatient(a, 'E2E Ipd')
  await page.goto('/app/ipd')
  await page.getByRole('button', { name: 'Admit patient' }).click()
  const m = modal(page)
  await pickPatient(m, p.fullName)
  await m.locator('label:has-text("Reason for admission") input').fill('Dengue fever, low platelets')
  await m.getByRole('button', { name: 'Admit', exact: true }).click()
  await expect(page).toHaveURL(/\/app\/ipd\/\d+$/)
  await expect(toast(page)).toContainText(/Admitted · ADM-/)
  const admissionId = Number(page.url().split('/').pop())

  await page.getByPlaceholder('Observation / plan').fill('Platelets 85,000. Continue fluids.')
  await page.getByRole('button', { name: 'Save to chart' }).click()
  await expect(toast(page)).toContainText('Saved to the chart')
  await expect(page.locator('.timeline')).toContainText('Platelets 85,000')

  await page.getByPlaceholder('Description').fill('Platelet count')
  await page.getByPlaceholder('Rate').fill('450')
  await page.getByRole('button', { name: 'Add charge' }).click()
  await expect(toast(page)).toContainText('Charge added')

  await page.getByRole('button', { name: 'Discharge', exact: true }).click()
  const d = modal(page)
  const summary = d.locator('textarea')
  if (!(await summary.inputValue()).trim()) await summary.fill('DIAGNOSIS\nDengue fever\n\nADVICE\nFluids, review in 3 days.')
  await d.getByRole('button', { name: /Discharge & create final bill/ }).click()
  await expect(toast(page)).toContainText('Discharged — final bill created in Billing')
  await expect(page.getByRole('link', { name: 'Final bill' })).toBeVisible()

  const adm = (await a.get(`/ipd/admissions/${admissionId}`)).admission
  expect(adm.status).toBe('DISCHARGED')
  expect(adm.invoiceId).toBeTruthy()
  await a.put(`/ipd/beds/${adm.bedId}/status`, { status: 'AVAILABLE' }) // leave the bed board as it was
})
