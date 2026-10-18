import { APIRequestContext, expect, Page, test } from '@playwright/test'
import { api, isoDate, modal, randomMobile, signIn, toast, uniq, USERS } from './helpers'

/** A strip-of-10, 12 % GST, Schedule H medicine with two batches, entered through a supplier bill. */
async function seedMedicine(request: APIRequestContext, token: string, schedule = 'H') {
  const a = api(request, token)
  const sup = (await a.get('/pharmacy/suppliers'))[0].id
  const name = 'E2E Amoxy ' + uniq()
  await a.post('/pharmacy/purchase-bills', { supplierId: sup, billNo: 'E2E-' + uniq(), billDate: isoDate(0), lines: [
    { name, batch: 'EA1', expiry: isoDate(200), packs: 3, freePacks: 0, packSize: 10, rate: 50, mrp: 80, gstPct: 12, discountPct: 0 },
    { name, batch: 'EB2', expiry: isoDate(700), packs: 5, freePacks: 1, packSize: 10, rate: 50, mrp: 85, gstPct: 12, discountPct: 0 }] })
  const rows = (await a.get('/inventory')).filter((i: { name: string }) => i.name === name)
  await a.post('/inventory', { ...rows[0], schedule, rack: 'E2E', genericName: 'Amoxycillin 500' })
  return { name, sku: rows[0].sku as string, sup }
}

async function addToBill(page: Page, name: string) {
  await page.getByLabel('Search medicine').fill(name)
  await expect(page.locator('.search-results button', { hasText: name }).first()).toBeVisible()
  await page.getByLabel('Search medicine').press('Enter')
}

test('pharmacy billing: strips, Schedule H doctor, split payment with credit to a new customer', async ({ page, context, request }) => {
  const token = await signIn(context, request, USERS.pharmacy)
  const { name } = await seedMedicine(request, token)
  await page.goto('/app/pharmacy?tab=pos')
  await addToBill(page, name)
  const row = page.locator('tbody tr', { hasText: name })
  await expect(row).toContainText('Sch H')
  await row.getByTitle('More').click() // + one strip → 20 tablets
  await expect(row.getByLabel('Units')).toHaveValue('20')
  await page.keyboard.press('F4')
  await expect(toast(page)).toContainText('Enter the prescribing doctor')
  await page.getByLabel('Doctor').fill('Dr E2E')
  await page.locator('.seg button', { hasText: 'Split' }).click()
  await page.locator('label:has-text("CASH") input').fill('100')
  await page.keyboard.press('F4')
  await expect(toast(page)).toContainText('For credit, enter the customer name and mobile number')
  const mobile = randomMobile()
  await page.getByLabel('Customer mobile').fill(mobile)
  await page.getByLabel('Customer name').fill('E2E Credit ' + uniq())
  await page.getByRole('button', { name: /Save bill/ }).click()
  const done = modal(page)
  await expect(done).toContainText(/Bill PH-\S+ saved/)
  await expect(done).toContainText('₹160') // 20 × ₹8 (strip ₹80 / 10), batch with the nearest expiry
  await expect(done).toContainText('on credit')
  await done.getByRole('button', { name: 'New bill' }).click()
  const a = api(request, token)
  const cust = (await a.get('/pharmacy/customers?q=' + mobile))[0]
  expect(Number(cust.due)).toBe(60)
})

test('pharmacy billing: hold a bill and resume it', async ({ page, context, request }) => {
  await signIn(context, request, USERS.pharmacy)
  await page.goto('/app/pharmacy?tab=pos')
  await addToBill(page, 'Paracetamol')
  await page.getByLabel('Customer name').fill('E2E Hold')
  await page.keyboard.press('F8')
  await expect(toast(page)).toContainText('Bill put on hold')
  await expect(page.locator('tbody tr')).toHaveCount(0)
  await page.getByRole('button', { name: /E2E Hold \(1\)/ }).click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.getByLabel('Customer name')).toHaveValue('E2E Hold')
})

test('purchases: enter a supplier bill with a new medicine; stock goes in', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.pharmacy))
  const name = 'E2E Newmed ' + uniq()
  await page.goto('/app/pharmacy?tab=purchase')
  await page.getByRole('button', { name: 'Enter supplier bill' }).click()
  const m = modal(page)
  await m.locator('label:has-text("Supplier bill no.") input').fill('INV-' + uniq())
  await m.getByLabel('Medicine', { exact: true }).fill(name)
  await m.getByLabel('Batch').fill('NB1')
  await m.getByLabel('Expiry').fill(isoDate(400))
  await m.getByLabel('Packs', { exact: true }).fill('4')
  await m.getByLabel('Free packs').fill('1')
  await m.getByLabel('Units per pack').fill('15')
  await m.getByLabel('Rate', { exact: true }).fill('60')
  await m.getByLabel('MRP', { exact: true }).fill('100')
  await m.getByRole('button', { name: /Save & add to stock/ }).click()
  await expect(toast(page)).toContainText('Supplier bill saved')
  const row = (await a.get('/inventory')).find((i: { name: string }) => i.name === name)
  expect(row.qty).toBe(75) // (4 + 1 free) × 15
  expect(row.packSize).toBe(15)
})

test('returns: a customer returns part of a bill from sales history', async ({ page, context, request }) => {
  const token = await signIn(context, request, USERS.pharmacy)
  const a = api(request, token)
  const sale = await a.post('/pharmacy/sales', { items: [{ sku: 'MED-0001', qty: 4 }], method: 'CASH' })
  await page.goto('/app/pharmacy?tab=sales')
  await page.locator('tr', { hasText: sale.saleNo }).getByTitle('Return').click()
  const m = modal(page)
  await expect(m).toContainText(sale.saleNo)
  await m.getByLabel(/^Return /).first().fill('2')
  await m.getByRole('button', { name: 'Save return' }).click()
  await expect(toast(page)).toContainText(/RT-\S+: refund/)
  const after = await a.get('/pharmacy/sales/' + sale.id)
  expect(after.status).toBe('PART_RETURNED')
})

test('customers & credit: receive a payment against dues', async ({ page, context, request }) => {
  const token = await signIn(context, request, USERS.pharmacy)
  const a = api(request, token)
  const mobile = randomMobile(), cname = 'E2E Dues ' + uniq()
  await a.post('/pharmacy/sales', { items: [{ sku: 'MED-0001', qty: 5 }], method: 'CREDIT', customerName: cname, customerPhone: mobile })
  await page.goto('/app/pharmacy?tab=customers')
  await page.locator('tr', { hasText: cname }).click()
  const m = modal(page)
  await expect(m).toContainText('Due')
  await m.getByRole('button', { name: 'Receive payment' }).click()
  const pay = modal(page)
  await pay.getByRole('button', { name: 'Save' }).click()
  await expect(toast(page)).toContainText('Payment received')
  expect(Number((await a.get('/pharmacy/customers?q=' + mobile))[0].due)).toBe(0)
})

test('stock count: count a rack and apply the difference', async ({ page, context, request }) => {
  const token = await signIn(context, request, USERS.pharmacy)
  const { name } = await seedMedicine(request, token, 'OTC')
  const rack = 'E2E'
  await page.goto('/app/pharmacy?tab=count')
  await page.getByRole('button', { name: 'Start a stock count' }).click()
  const m = modal(page)
  await m.locator('label:has-text("Rack / shelf") input').fill(rack)
  await m.getByRole('button', { name: 'Start' }).click()
  const sheet = modal(page)
  await sheet.getByPlaceholder(/Scan barcode/).fill(name)
  await sheet.getByLabel(`Counted ${name}`).first().fill('25') // batch EA1: system 30
  await sheet.getByRole('button', { name: 'Apply to stock' }).click()
  await modal(page).getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(toast(page)).toContainText('Stock updated from the count')
  const a = api(request, token)
  const b = (await a.get('/inventory')).find((i: { name: string; batch: string }) => i.name === name && i.batch === 'EA1')
  expect(b.qty).toBe(25)
})

test('returns: expired stock is written off', async ({ page, context, request }) => {
  const token = await signIn(context, request, USERS.pharmacy)
  const a = api(request, token)
  const name = 'E2E Expired ' + uniq()
  await a.post('/inventory', { sku: '', name, category: 'Tablet', batch: 'OLD1', expiry: isoDate(-10), qty: 12, reorderLevel: 0, mrp: 50, packSize: 1, gstPct: 12, schedule: '' })
  await page.goto('/app/pharmacy?tab=returns')
  await page.getByRole('button', { name: /Expiry \/ damage write-off/ }).click()
  const m = modal(page)
  await expect(m.getByLabel(`Units of ${name}`)).toHaveValue('12') // expired batches are pre-ticked
  await m.getByRole('button', { name: 'Save' }).click()
  await expect(toast(page)).toContainText(/WO-\S+ saved/)
  expect((await a.get('/inventory')).find((i: { name: string }) => i.name === name).qty).toBe(0)
})

test('pharmacy reports include GST, profit, dues and the H1 register', async ({ page, context, request }) => {
  await signIn(context, request, USERS.pharmacy)
  await page.goto('/app/pharmacy?tab=reports')
  const list = page.locator('.builder .card').first()
  for (const r of ['GST sales (rate-wise)', 'GST sales by HSN (for GSTR-1)', 'GST purchases (input tax)', 'Profit by medicine', 'Supplier dues', 'Customer dues (credit)', 'Schedule H1 / X register', 'Returns & write-offs'])
    await expect(list.getByRole('button', { name: r })).toBeVisible()
  await list.getByRole('button', { name: 'GST sales (rate-wise)' }).click()
  await expect(page.locator('main table').last()).toContainText('12')
})
