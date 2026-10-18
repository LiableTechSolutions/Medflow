import { APIRequestContext, BrowserContext, expect, Page } from '@playwright/test'

/** Demo password from backend config (medflow.demo-password); override with MEDFLOW_DEMO_PASSWORD. */
export const PASSWORD = process.env.MEDFLOW_DEMO_PASSWORD ?? 'medflow123'
export const USERS = {
  admin: 'admin@medflow.local',
  doctor: 'doctor@medflow.local',
  desk: 'desk@medflow.local',
  pharmacy: 'pharmacy@medflow.local',
  lab: 'lab@medflow.local',
  superadmin: 'superadmin@medflow.local',
}

/** Unique suffix so every run creates its own records. */
export const uniq = () => Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36)
export const randomMobile = () => '9' + String(Math.floor(1e8 + Math.random() * 9e8))
export const isoDate = (daysAhead: number) => new Date(Date.now() + daysAhead * 86400000).toLocaleDateString('en-CA')

export async function apiToken(request: APIRequestContext, email: string) {
  const r = await request.post('/api/v1/auth/login', { data: { email, password: PASSWORD } })
  expect(r.ok(), `login ${email}`).toBeTruthy()
  return (await r.json()).token as string
}

/** Small API client for test set-up and checks (same endpoints the screens use). */
export function api(request: APIRequestContext, token: string) {
  const headers = { Authorization: 'Bearer ' + token }
  const call = async (method: 'get' | 'post' | 'put' | 'delete', path: string, data?: unknown) => {
    const r = await request[method]('/api/v1' + path, { headers, data })
    const body = await r.text()
    if (!r.ok()) throw new Error(`${method.toUpperCase()} ${path} → ${r.status()} ${body}`)
    return body ? JSON.parse(body) : null
  }
  return {
    get: (p: string) => call('get', p),
    post: (p: string, d?: unknown) => call('post', p, d ?? {}),
    put: (p: string, d?: unknown) => call('put', p, d ?? {}),
    del: (p: string) => call('delete', p),
  }
}

/** Open the app already signed in as a user (and in a given language) without going through the login form. */
export async function signIn(context: BrowserContext, request: APIRequestContext, email: string, locale = 'en') {
  const token = await apiToken(request, email)
  await context.addInitScript(([t, l]) => {
    localStorage.setItem('medflow.token', t)
    localStorage.setItem('medflow.locale', l)
    // Printing opens the system print dialog; in tests it is a no-op (the document is still rendered into #print-root).
    window.print = () => {}
  }, [token, locale])
  // Confirmation prompts ("Queue this campaign?") are accepted.
  context.on('page', p => p.on('dialog', d => d.accept()))
  return token
}

/** Type in a patient search box and choose the matching patient. */
export async function pickPatient(scope: Page | ReturnType<Page['locator']>, name: string, placeholder = 'Search patient by name, UHID or phone') {
  const box = scope.getByPlaceholder(placeholder)
  await box.fill(name)
  await scope.locator('.search-results button', { hasText: name }).first().click()
}

/** Create a patient through the API for a test (unique name). */
export async function newPatient(a: ReturnType<typeof api>, prefix: string, extra: Record<string, unknown> = {}) {
  return a.post('/patients', { fullName: `${prefix} ${uniq()}`, gender: 'F', age: 40, ...extra }) as Promise<{ id: number; uhid: string; fullName: string }>
}

export const toast = (page: Page) => page.locator('.toast').last()
export const sideNav = (page: Page) => page.locator('aside.side nav')
export const modal = (page: Page) => page.locator('.modal').last()
