import { expect, test } from '@playwright/test'
import { api, apiToken, signIn, toast, uniq, USERS } from './helpers'

test('queue: walk-in token is called and shows on the TV board', async ({ page, context, request }) => {
  await signIn(context, request, USERS.admin)
  const name = 'E2E Walkin ' + uniq()
  await page.goto('/app/queue')
  await page.locator('button.card.stat', { hasText: 'Pharmacy' }).click()
  await page.locator('label:has-text("Patient name") input').fill(name)
  await page.getByRole('button', { name: 'Issue token' }).click()
  await expect(toast(page)).toContainText(/Token \S+ issued/)
  const tokenNo = (await toast(page).textContent())!.match(/Token (\S+) issued/)![1]

  // Call until our token is being served (earlier tokens may be ahead of it).
  for (let i = 0; i < 15; i++) {
    if ((await page.locator('.token-big').textContent())?.trim() === tokenNo) break
    await page.getByRole('button', { name: 'Call next' }).click()
    await page.waitForTimeout(300)
  }
  await expect(page.locator('.token-big')).toHaveText(tokenNo)

  await page.goto('/display/queue')
  await expect(page.locator('body')).toContainText(tokenNo)
})

test('public website: a visitor books online, and the booking waits for registration', async ({ page, request }) => {
  await api(request, await apiToken(request, USERS.admin)).put('/fields', { form: 'booking', key: 'phone', mode: 'OPTIONAL' })
  const name = 'E2E Visitor ' + uniq()
  await page.goto('/site')
  await page.locator('#book label:has-text("Your name") input').fill(name)
  await page.locator('#book input[type=date]').fill(new Date(Date.now() + 30 * 86400000).toLocaleDateString('en-CA'))
  const slot = page.locator('#book').getByRole('button', { name: /^\d{2}:\d{2}$/ }).first()
  await slot.click()
  await page.locator('#book').getByRole('button', { name: 'Confirm appointment' }).click()
  await expect(page.locator('#book')).toContainText("You're booked!")
  const a = api(request, await apiToken(request, USERS.admin))
  expect(await a.get(`/patients?q=${encodeURIComponent(name)}`)).toHaveLength(0)
})

test('public website: a field the clinic makes required is asked for and enforced', async ({ page, request }) => {
  const a = api(request, await apiToken(request, USERS.admin))
  await a.put('/fields', { form: 'booking', key: 'phone', mode: 'REQUIRED' })
  try {
    await page.goto('/site')
    await expect(page.locator('#book')).toContainText('Mobile number *')
    await page.locator('#book label:has-text("Your name") input').fill('E2E No Phone ' + uniq())
    await page.locator('#book').getByRole('button', { name: /^\d{2}:\d{2}$/ }).first().click()
    await page.locator('#book').getByRole('button', { name: 'Confirm appointment' }).click()
    await expect(page.locator('#book .alert.bad')).toContainText('Mobile number')
  } finally {
    await a.put('/fields', { form: 'booking', key: 'phone', mode: 'OPTIONAL' })
  }
})
