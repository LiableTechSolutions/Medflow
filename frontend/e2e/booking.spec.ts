import { expect, test } from '@playwright/test'
import { api, isoDate, modal, signIn, toast, uniq, USERS } from './helpers'

test('book by name → booking is not a patient yet → register & check in at arrival', async ({ page, context, request }) => {
  const token = await signIn(context, request, USERS.admin)
  const name = 'E2E Guest ' + uniq()
  const day = isoDate(20 + Math.floor(Math.random() * 60))

  // 1. Book by name only (no patient record is created).
  await page.goto('/app/appointments')
  await page.getByRole('button', { name: 'New booking' }).click()
  const m = modal(page)
  await expect(m.getByRole('button', { name: 'New / by name' })).toHaveClass(/active/)
  await m.locator('label:has-text("Name") input').first().fill(name)
  await m.locator('label:has-text("Date") input[type=date]').fill(day)
  const slot = m.getByRole('button', { name: /^\d{2}:\d{2}$/ }).first()
  await expect(slot).toBeVisible()
  const time = (await slot.textContent())!.trim()
  await slot.click()
  await m.getByRole('button', { name: 'Confirm booking' }).click()
  await expect(toast(page)).toContainText(`Booked ${name} at ${time}`)

  const booked = (await api(request, token).get(`/appointments?date=${day}`)).find((a: { patientName: string }) => a.patientName === name)
  expect(booked.registered).toBe(false)
  expect(await api(request, token).get(`/patients?q=${encodeURIComponent(name)}`)).toHaveLength(0)

  // 2. On the day: open the booking, register the person, check in.
  await page.locator('.card-head input[type=date]').fill(day)
  const chip = page.locator('.appt-chip', { hasText: name })
  await expect(chip).toContainText('not registered')
  await chip.click()
  await page.getByRole('button', { name: 'Register & check in' }).click()
  const reg = modal(page)
  await expect(reg).toContainText(`Register ${name}`)
  await reg.getByRole('button', { name: 'Register & link' }).click()
  await expect(toast(page)).toContainText('and checked in')
  await expect(modal(page)).toContainText('Checked in')

  const after = (await api(request, token).get(`/appointments?date=${day}`)).find((a: { id: number }) => a.id === booked.id)
  expect(after.registered).toBe(true)
  expect(after.uhid).toMatch(/^UH/)
  expect(after.status).toBe('CHECKED_IN')
})

test('checking in an unregistered booking is refused by the server', async ({ request }) => {
  const { apiToken } = await import('./helpers')
  const a = api(request, await apiToken(request, USERS.admin))
  const day = isoDate(90 + Math.floor(Math.random() * 60))
  const slots: string[] = await (await request.get(`/api/v1/public/slots?doctorId=1&date=${day}`)).json()
  const b = await a.post('/appointments', { doctorId: 1, apptDate: day, startTime: slots[0], guestName: 'E2E Walk-in ' + uniq() })
  await expect(a.put(`/appointments/${b.id}/status`, { status: 'CHECKED_IN' })).rejects.toThrow(/409/)
})
