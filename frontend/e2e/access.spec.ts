import { expect, test } from '@playwright/test'
import { api, apiToken, sideNav, signIn, USERS } from './helpers'

test.describe('Role-based access', () => {
  test('front desk does not see Settings or Laboratory in the menu', async ({ page, context, request }) => {
    await signIn(context, request, USERS.desk)
    await page.goto('/app')
    await expect(sideNav(page)).toContainText('Appointments')
    await expect(sideNav(page)).not.toContainText('Settings')
    await expect(sideNav(page)).not.toContainText('Laboratory')
  })

  test('lab technician cannot see the operation theatre', async ({ page, context, request }) => {
    await signIn(context, request, USERS.lab)
    await page.goto('/app')
    await expect(sideNav(page)).toContainText('Laboratory')
    await expect(sideNav(page)).not.toContainText('Operation theatre')
  })

  test('an extra role adds its screens and the "View as" switch; removing it takes them away', async ({ page, context, request }) => {
    const admin = api(request, await apiToken(request, USERS.admin))
    const desk = (await admin.get('/users')).find((u: { email: string }) => u.email === USERS.desk)
    try {
      await admin.put(`/users/${desk.id}`, { role: 'RECEPTION', extraRoles: ['LAB_TECH'], doctorId: null })
      await signIn(context, request, USERS.desk)
      await page.goto('/app')
      await expect(sideNav(page)).toContainText('Laboratory')
      await expect(page.locator('select.role-switch')).toBeVisible()
    } finally {
      await admin.put(`/users/${desk.id}`, { role: 'RECEPTION', extraRoles: [], doctorId: null })
    }
    await page.reload()
    await expect(sideNav(page)).not.toContainText('Laboratory')
  })
})
