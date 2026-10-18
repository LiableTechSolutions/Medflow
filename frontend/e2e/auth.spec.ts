import { expect, test } from '@playwright/test'
import { PASSWORD } from './helpers'

test.describe('Sign in', () => {
  test('admin signs in through the login form and lands on the clinic dashboard', async ({ page }) => {
    await page.goto('/login')
    await page.getByRole('button', { name: 'Admin', exact: true }).click()
    await page.locator('input[type=password]').fill(PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL(/\/app$/)
    await expect(page.locator('.page-head h1')).toContainText('Clinic Admin')
  })

  test('a wrong password shows an error and stays on the login page', async ({ page }) => {
    await page.goto('/login')
    await page.locator('input[type=password]').fill('not-the-password')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.locator('.alert.bad')).toContainText('Invalid email or password')
    await expect(page).toHaveURL(/\/login$/)
  })

  for (const [role, label, sub] of [['Pharmacist', 'Pharmacist', 'Pharmacy'], ['Lab tech', 'Lab tech', 'Laboratory']] as const) {
    test(`${role} gets their own dashboard`, async ({ page }) => {
      await page.goto('/login')
      await page.getByRole('button', { name: label, exact: true }).click()
      await page.locator('input[type=password]').fill(PASSWORD)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await expect(page.locator('.page-head p')).toContainText(sub)
    })
  }
})
