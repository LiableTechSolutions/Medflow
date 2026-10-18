import { expect, test } from '@playwright/test'
import { api, modal, randomMobile, signIn, toast, uniq, USERS } from './helpers'

test('one mobile for a family: members listed, number changed for the whole family, change logged', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  const surname = 'Etest' + uniq()
  const phone = randomMobile()
  const parent = await a.post('/patients', { fullName: `Ravi ${surname}`, gender: 'M', phone })
  const child = await a.post('/patients', { fullName: `Mira ${surname}`, gender: 'F', age: 6, familyOf: parent.id, relation: 'CHILD' })
  expect(child.phone).toBe(phone)
  expect(child.familyName).toBe(`${surname} family`)

  await page.goto(`/app/patients/${parent.id}`)
  const card = page.locator('.card', { hasText: 'Family & contact' })
  await expect(card).toContainText(`Mira ${surname}`)
  await expect(card).toContainText('shared with 1 family member')

  const newPhone = randomMobile()
  await card.getByRole('button', { name: 'Change number' }).click()
  const dlg = modal(page)
  await dlg.locator('label:has-text("New mobile number") input').fill(newPhone)
  await dlg.getByText(/Everyone in the family on/).click()
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(toast(page)).toContainText('Mobile number updated')

  const fam = await a.get(`/patients/${child.id}/family`)
  expect(fam.patient.phone).toBe(newPhone)
  expect(fam.log[0].new_value).toBe(newPhone)
})

test('separating a member keeps their records and gives them their own number', async ({ request }) => {
  const { apiToken } = await import('./helpers')
  const a = api(request, await apiToken(request, USERS.admin))
  const surname = 'Esep' + uniq()
  const phone = randomMobile()
  const p1 = await a.post('/patients', { fullName: `Asha ${surname}`, phone })
  const p2 = await a.post('/patients', { fullName: `Vir ${surname}`, age: 19, familyOf: p1.id, relation: 'CHILD' })
  const own = randomMobile()
  const r = await a.post(`/patients/${p2.id}/separate`, { phone: own, note: 'Now an adult' })
  expect(r.patient.familyId).toBeNull()
  expect(r.patient.phone).toBe(own)
  expect(r.patient.uhid).toBe(p2.uhid)
})
