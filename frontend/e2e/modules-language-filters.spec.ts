import { expect, test } from '@playwright/test'
import { api, apiToken, sideNav, signIn, toast, USERS } from './helpers'

test('a module not in the plan stays visible but locked, and its screens are hidden', async ({ page, context, request }) => {
  const vendor = api(request, await apiToken(request, USERS.superadmin))
  await vendor.put('/platform/tenants/default/modules/HRM', { licensed: false })
  try {
    await signIn(context, request, USERS.admin)
    await page.goto('/app/marketplace')
    const card = page.locator('.mod-card', { hasText: 'HR & Roster' })
    await expect(card).toContainText('Not in your plan')
    await card.locator('.switch').click()
    await expect(toast(page)).toContainText('not included in your current plan')
    await expect(sideNav(page)).not.toContainText('HR & Roster')
  } finally {
    await vendor.put('/platform/tenants/default/modules/HRM', { licensed: true })
  }
})

test('Hindi: labels come from the label service, patient and doctor names stay as entered', async ({ page, context, request }) => {
  await signIn(context, request, USERS.admin, 'hi')
  await page.goto('/app')
  await expect(sideNav(page)).toContainText('डैशबोर्ड')
  await expect(sideNav(page)).toContainText('ऑपरेशन थिएटर')
  await expect(page.locator('main')).toContainText('Dr. Meera Iyer')
  await page.goto('/app/patients')
  await expect(page.getByRole('button', { name: 'फ़िल्टर' })).toBeVisible()
})

test('table filters open as an inline card, not a pop-up', async ({ page, context, request }) => {
  await signIn(context, request, USERS.admin)
  await page.goto('/app/patients')
  await page.getByRole('button', { name: 'Filters' }).click()
  const card = page.locator('.dt-filter-card')
  await expect(card).toBeVisible()
  await expect(page.locator('.dt-panel')).toHaveCount(0)
  await expect(page.locator('.modal')).toHaveCount(0)
  await card.getByRole('button', { name: 'Close filters' }).click()
  await expect(card).toHaveCount(0)
})

test('global search box filters the patient table', async ({ page, context, request }) => {
  await signIn(context, request, USERS.admin)
  await page.goto('/app/patients')
  await page.getByPlaceholder('Search all columns…').fill('Ananya')
  await expect(page.locator('table tbody tr')).toHaveCount(1)
  await expect(page.locator('table tbody')).toContainText('Ananya Desai')
})
