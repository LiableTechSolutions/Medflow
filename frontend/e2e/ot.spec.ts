import { expect, test } from '@playwright/test'
import { api, isoDate, signIn, toast, uniq, USERS } from './helpers'

/** A random day years ahead, so repeated runs never collide with earlier test surgeries. */
const farDay = () => 400 + Math.floor(Math.random() * 3000)

test('operation theatre: the safety checklist blocks the case until required items are ticked', async ({ page, context, request }) => {
  const a = api(request, await signIn(context, request, USERS.admin))
  // A theatre of its own so the demo theatres are not affected; switched off again at the end.
  const code = 'E2E' + uniq().slice(-5).toUpperCase()
  const theatres = await a.post('/ot/theatres', { code, name: `Test OT ${code}`, theatreType: 'MINOR' })
  const theatre = theatres.find((t: { code: string }) => t.code === code)
  const doctors = await a.get('/masters/doctors')
  const surgeon = doctors.find((d: { fullName: string }) => d.fullName === 'Dr. Rahul Menon') ?? doctors[0]
  const proc = (await a.get('/ot/procedures')).find((p: { code: string }) => p.code === 'MN-ABSCESS')
  try {
    const created = await a.post('/ot/cases', { patientId: 1, theatreId: theatre.id, surgeonId: surgeon.id, procedureId: proc.id, scheduledAt: `${isoDate(farDay())}T09:00:00` })
    await page.goto(`/app/ot/${created.case.id}`)

    await page.getByRole('button', { name: 'Start pre-op' }).click()
    await expect(page.locator('.ot-step.now')).toContainText('Pre-op')

    // Not ready: the server refuses and says what is missing.
    await page.getByRole('button', { name: 'Patient into theatre' }).click()
    await expect(toast(page)).toContainText('Complete the checklist before the patient enters the theatre')

    // Tick every item in the pre-op and sign-in sections.
    for (const section of ['Pre-operative (ward)', 'Sign in']) {
      const group = page.locator('.check-group', { hasText: section })
      const boxes = group.locator('input[type=checkbox]')
      for (let i = 0; i < await boxes.count(); i++) {
        await boxes.nth(i).check()
        await expect(boxes.nth(i)).toBeChecked()
      }
      await expect(group).toHaveClass(/complete/)
    }

    await page.getByRole('button', { name: 'Patient into theatre' }).click()
    await expect(page.locator('.ot-step.now')).toContainText('In theatre')
    await expect(page.getByRole('button', { name: 'Start surgery (incision)' })).toBeVisible()
  } finally {
    await a.post('/ot/theatres', { id: theatre.id, code, name: `Test OT ${code}`, theatreType: 'MINOR', active: false })
  }
})

test('operation theatre: a theatre cannot be double-booked', async ({ request }) => {
  const { apiToken } = await import('./helpers')
  const a = api(request, await apiToken(request, USERS.admin))
  const code = 'E2E' + uniq().slice(-5).toUpperCase()
  const theatre = (await a.post('/ot/theatres', { code, name: `Test OT ${code}`, theatreType: 'MINOR' })).find((t: { code: string }) => t.code === code)
  const doctors = await a.get('/masters/doctors')
  const at = `${isoDate(farDay())}T10:00:00`
  try {
    await a.post('/ot/cases', { patientId: 1, theatreId: theatre.id, surgeonId: doctors[0].id, procedureName: 'Test procedure', scheduledAt: at, durationMin: 60 })
    await expect(a.post('/ot/cases', { patientId: 2, theatreId: theatre.id, surgeonId: doctors[1].id, procedureName: 'Overlap', scheduledAt: at, durationMin: 30 }))
      .rejects.toThrow(/409.*is booked/)
  } finally {
    await a.post('/ot/theatres', { id: theatre.id, code, name: `Test OT ${code}`, theatreType: 'MINOR', active: false })
  }
})
