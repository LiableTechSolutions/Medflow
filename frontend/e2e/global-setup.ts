import { request } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PASSWORD, USERS } from './helpers'

/**
 * The tests run against the demo workspace someone may also be using by hand. Settings the tests change (WhatsApp
 * mode / link target, which form fields are required) are remembered here and put back by global-teardown.ts.
 */
const FILE = path.join(os.tmpdir(), 'medflow-e2e-saved-settings.json') // outside test-results, which Playwright empties
const base = () => process.env.E2E_BASE_URL ?? 'http://localhost:5174'

async function admin() {
  const ctx = await request.newContext({ baseURL: base() })
  const r = await ctx.post('/api/v1/auth/login', { data: { email: USERS.admin, password: PASSWORD } })
  const token = (await r.json()).token as string
  return { ctx, headers: { Authorization: 'Bearer ' + token } }
}

export default async function globalSetup() {
  try {
    const { ctx, headers } = await admin()
    const wa = await (await ctx.get('/api/v1/whatsapp/settings', { headers })).json()
    const cfg = await (await ctx.get('/api/v1/config', { headers })).json()
    const fields = Object.entries(cfg).filter(([k]) => k.startsWith('fields.')).map(([k, v]) => {
      const [, form, key] = k.split('.'); return { form, key, mode: v }
    })
    fs.mkdirSync(path.dirname(FILE), { recursive: true })
    fs.writeFileSync(FILE, JSON.stringify({ whatsapp: { mode: wa.mode, linkTarget: wa.linkTarget, countryCode: wa.countryCode }, fields }))
    await ctx.dispose()
  } catch { /* backend not up yet: tests will report it */ }
}

export async function restore() {
  if (!fs.existsSync(FILE)) return
  const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'))
  const { ctx, headers } = await admin()
  await ctx.put('/api/v1/whatsapp/settings', { headers, data: saved.whatsapp })
  for (const f of saved.fields ?? []) await ctx.put('/api/v1/fields', { headers, data: f })
  await ctx.dispose()
  fs.rmSync(FILE)
}
