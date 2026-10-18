import { expect, test } from '@playwright/test'
import { modal, signIn, toast, uniq, USERS } from './helpers'

test('vendor console: issue a license key for an installed copy', async ({ page, context, request }) => {
  await signIn(context, request, USERS.superadmin)
  const customer = 'E2E Offline Hospital ' + uniq()
  await page.goto('/platform/licenses')
  await page.getByRole('button', { name: 'Issue license' }).click()
  const m = modal(page)
  await m.locator('label:has-text("Customer (hospital) name") input').fill(customer)
  await m.locator('label:has-text("Installation ID") input').fill('K7QM-2XPA-9TRW-4HCN')
  await m.locator('label:has-text("Edition") select').selectOption('HOSPITAL')
  await m.getByRole('button', { name: 'Issue license key' }).click()
  await expect(toast(page)).toContainText('License issued')
  const key = modal(page)
  await expect(key).toContainText(customer)
  await expect(key.locator('textarea')).toHaveValue(/^MF1\./)
  await key.getByRole('button', { name: 'Copy key' }).isVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('main')).toContainText(customer)
})

test('vendor console: a key with no installation ID is limited to a short trial', async ({ page, context, request }) => {
  await signIn(context, request, USERS.superadmin)
  await page.goto('/platform/licenses')
  await page.getByRole('button', { name: 'Issue license' }).click()
  const m = modal(page)
  await m.locator('label:has-text("Customer (hospital) name") input').fill('E2E Unbound ' + uniq())
  await m.getByRole('button', { name: 'Issue license key' }).click()
  await expect(m.locator('.alert.bad')).toContainText('at most 31 days')
  await m.locator('label:has-text("Type") select').selectOption('TRIAL')
  await m.getByRole('button', { name: 'Issue license key' }).click()
  await expect(toast(page)).toContainText('License issued')
})
