const TOKEN_KEY = 'medflow.token'

/**
 * Where the API lives. Empty (the default) = same address as the web app, as in development (Vite proxy) and the
 * installed app. A hosted web app on its own domain sets VITE_API_BASE at build time, e.g. https://api.example.com.
 */
export const API_BASE = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(/\/+$/, '')
const API = API_BASE + '/api/v1'
/** Absolute address of an API path, for links that leave the app (bill links, webhook URLs). */
export const apiUrl = (path: string) => (API_BASE || window.location.origin) + path

export function getToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY) } catch { return null }
}
export function setToken(t: string | null) {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ }
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

/** Public pages pick their workspace from ?tenant=<slug> (e.g. /site?tenant=citycare). */
const publicTenant = new URLSearchParams(window.location.search).get('tenant')

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken()
  const r = await fetch(API + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(publicTenant && path.startsWith('/public/') ? { 'X-Tenant': publicTenant } : {}),
      ...(init?.headers ?? {}),
    },
  })
  if (r.status === 401 && !path.startsWith('/auth/login')) {
    setToken(null)
    window.dispatchEvent(new Event('medflow:logout'))
  }
  if (!r.ok) {
    let msg = r.statusText
    try { const j = await r.json(); msg = j.message || j.error || msg } catch { /* not json */ }
    // Installed copy without an active license: changes are refused; show the license popup.
    if (r.status === 402) window.dispatchEvent(new Event('medflow:license'))
    // A reset password must be changed before anything else works.
    if (r.status === 428) window.dispatchEvent(new Event('medflow:password'))
    throw new ApiError(r.status, msg)
  }
  return r.json() as Promise<T>
}

const get = <T,>(p: string) => req<T>(p)
const post = <T,>(p: string, body?: unknown) => req<T>(p, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })
const put = <T,>(p: string, body?: unknown) => req<T>(p, { method: 'PUT', body: JSON.stringify(body) })

export type LicenseStatus = 'CLOUD' | 'VALID' | 'EXPIRING' | 'GRACE' | 'EXPIRED' | 'MISSING' | 'INVALID' | 'CLOCK_TAMPERED'
export type LicenseState = {
  mode: 'cloud' | 'client'; status: LicenseStatus; writeAllowed: boolean; message?: string | null; installationId?: string | null
  lid?: string | null; customer?: string | null; edition?: string | null; modules?: string[] | null; seats: number; seatsUsed: number
  type?: string | null; issuedOn?: string | null; validUntil?: string | null; graceUntil?: string | null; daysLeft?: number | null; setupDone: boolean
}
export type SetupInput = { hospitalName: string; city: string; phone: string; adminName: string; adminEmail: string; adminPassword: string }
export type IssuedLicense = {
  id: number; lid: string; customer: string; tenantId?: string | null; edition: string; modules: string; seats: number; installationId: string
  licenseType: string; issuedOn: string; validUntil: string; graceDays: number; token: string; note?: string | null; issuedBy?: string | null; createdAt: string
}
export type IssueLicenseInput = {
  customer: string; tenantId?: string | null; edition: string; modules?: string[]; seats: number; installationId: string
  type: string; validUntil: string; graceDays: number; note?: string
}

export type WhatsAppSettings = {
  mode: 'LINK' | 'EVOLUTION'; countryCode: string; linkTarget: 'AUTO' | 'APP' | 'WEB'; evolutionUrl: string; evolutionInstance: string
  evolutionApiKeySet?: boolean; evolutionApiKeyHint?: string; evolutionApiKey?: string
}
export type WhatsAppSendInput = { phone: string; text: string; patientId?: number | null; context?: string; name?: string; attachment?: { fileName: string; mimeType: string; base64: string } }
export type WhatsAppResult = { mode: 'LINK' | 'EVOLUTION'; status: 'OPENED' | 'SENT' | 'QUEUED' | 'FAILED'; phone: string; link: string; error?: string }
export type WhatsAppMessage = {
  id: number; phone: string; patient_id?: number; patient_name?: string; body: string; attachment?: string; channel: string; status: string
  error?: string; context?: string; sent_by?: string; created_at: string; sent_at?: string; attempts?: number
}
export type RecoveryRequest = { installationId: string; requestCode: string; admins: { id: number; name: string; email: string }[] }

export type Note = { key: string; kind: string; severity: 'info' | 'warn' | 'bad'; title: string; detail: string; link: string; read: boolean }
export type AuditRow = {
  id: number; at: string; user_email?: string; action: string; entity?: string; entity_id?: string; path: string; status: number
  before_json?: string; after_json?: string; request?: string; ip?: string
}
export type FileAttachment = { id: number; entity: string; entityId: number; fileName: string; mimeType: string; sizeBytes: number; note?: string; uploadedBy?: string; at: string }
export type MessagingSettings = Record<string, string | boolean>
export type OutboxMessage = {
  id: number; channel: 'EMAIL' | 'SMS'; recipient: string; subject?: string; body: string; attachment?: string; context?: string; status: string
  error?: string; attempts: number; sent_by?: string; created_at: string; sent_at?: string
}
export type PaymentSettings = {
  upiId: string; upiName: string; razorpayKeyId: string; razorpayBase: string; razorpayKeySecretSet: boolean; webhookSecretSet: boolean; webhookPath: string
  razorpayKeySecret?: string; webhookSecret?: string
}
export type PaymentLink = { id: number; kind: string; ref_id: number; provider_id: string; short_url: string; amount: number; status: string; paid_at?: string; created_at?: string }
export type ApiKeyRow = { id: number; name: string; prefix: string; scope: string; created_by?: string; created_at: string; last_used?: string; revoked_at?: string }
export type WebhookInfo = {
  events: string[]
  endpoints: { id: number; url: string; events: string; secret: string; active: boolean; created_at: string }[]
  deliveries: { id: number; endpoint_id: number; url: string; event: string; status: string; response_code?: number; error?: string; attempts: number; created_at: string; delivered_at?: string }[]
  testStatus?: string
}
export type OnlineSettings = {
  vendorUrl: string; currentVersion: string; canInstall: boolean; autoCheck: boolean; backupEnabled: boolean; backupPasswordSet: boolean
  lastBackup?: string; lastBackupError?: string; latest?: { version: string; notes?: string; size_bytes?: number } | null; downloaded?: string
}
export type Release = { id: number; version: string; notes?: string; file_name: string; size_bytes: number; sha256: string; published: boolean; created_at: string }

export type User = { id: number; email: string; fullName: string; role: string; tenantId: string; roles: string[]; doctorId?: number | null }
export type UserRow = { id: number; email: string; fullName: string; role: string; roles: string[]; doctorId?: number | null; doctorName?: string | null; phone?: string | null; mfaEnabled?: boolean }
export type UserForm = { fullName?: string; email?: string; role: string; extraRoles: string[]; doctorId: number | null; phone?: string | null }
export type RoleInfo = { code: string; name: string; builtIn: boolean; users: number }
export type Perm = { view: boolean; edit: boolean }
export type Perms = Record<string, Perm>
export type AccessMatrix = { roles: string[]; roleNames: Record<string, string>; modules: string[]; matrix: Record<string, Perms> }
export type Report = {
  key: string; name: string; description: string; chart: string | null; from: string; to: string
  columns: { key: string; label: string; type: string }[]; rows: Record<string, unknown>[]
}
export type ReportDef = { key: string; group: string; name: string; description: string }
export type SaleItem = {
  id: number; itemId: number; name: string; batch?: string; qty: number; mrp: number; amount: number; unitPrice?: number; discount?: number
  gstPct?: number; taxable?: number; tax?: number; hsn?: string; schedule?: string; returnedQty?: number
}
export type Sale = {
  id: number; saleNo: string; patientId?: number; customerName: string; customerPhone?: string; encounterId?: number; saleAt: string
  subtotal: number; discount: number; taxable?: number; tax?: number; roundOff?: number; total: number; paid?: number; due?: number; returned?: number
  status?: string; method: string; soldBy?: string; doctorName?: string; rxRef?: string; items: SaleItem[]
  payments?: { kind: string; method: string; amount: number; at: string }[]
}
export type SaleInput = {
  patientId?: number | null; customerName?: string; customerPhone?: string; encounterId?: number; doctorName?: string; rxRef?: string
  items: { itemId?: number; sku?: string; qty: number; discountPct?: number }[]; discount: number; method?: string; payments?: { method: string; amount: number }[]
}
export type BillLine = {
  itemId?: number | null; sku?: string; name: string; category?: string; hsn?: string; batch: string; expiry: string; packs: number; freePacks: number
  packSize: number; rate: number; mrp: number; gstPct: number; discountPct: number
}
export type PurchaseBill = {
  id: number; entryNo: string; supplierId: number; supplierName: string; billNo: string; billDate: string; poId?: number; subtotal: number
  discount: number; taxable: number; tax: number; total: number; paid: number; notes?: string; createdBy?: string; createdAt: string
  items: (BillLine & { id: number; taxable: number; tax: number; amount: number })[]
}
export type SupplierDue = { id: number; name: string; phone?: string; billed: number; paid: number; returned: number; due: number; last_bill?: string }
export type PharmacyReturn = {
  id: number; return_no: string; kind: 'SALE' | 'SUPPLIER' | 'EXPIRY'; at: string; total: number; tax: number; refund_method?: string; reason?: string
  by_user?: string; sale_no?: string; customer?: string; supplier?: string; items: number; item_list: string
}
export type PharmacyCustomer = { id: number; uhid: string; full_name: string; phone?: string; bills: number; spent: number; due: number; last_visit: string }
export type StockCount = {
  id: number; count_no: string; scope: string; status: 'OPEN' | 'APPLIED'; note?: string; created_by?: string; created_at: string; applied_at?: string
  lines?: number; counted?: number; differences?: number
  items?: { id: number; item_id: number; sku: string; name: string; batch?: string; expiry?: string; rack?: string; category: string; barcode?: string
    system_qty: number; counted_qty: number | null; unit_price: number }[]
}
export type RxCandidate = {
  encounterId: number; patientId: number; patientName: string; uhid: string; doctorName: string; visitAt: string
  lines: { drug: string; frequency?: string; duration?: string; match: { id: number; name: string; qty: number; mrp: number; batch?: string } | null }[]
}
export type StockTxn = { id: number; itemId: number; itemName: string; txnType: string; qty: number; ref?: string; at: string; userName?: string }
export type Row = Record<string, unknown>
export type Supplier = { id?: number; name: string; contact?: string; phone?: string; email?: string; gstin?: string; address?: string; active: boolean }
export type PoItem = { id?: number; itemId?: number | null; name: string; qty: number; rate: number; receivedQty?: number; batch?: string; expiry?: string }
export type PurchaseOrder = {
  id: number; poNo: string; supplierId: number; supplierName: string; status: string; orderDate: string; expectedDate?: string
  total: number; notes?: string; receivedAt?: string; items: PoItem[]
}
export type OrderLine = { id?: number; refId: number; kind: 'ITEM' | 'TEST' | 'PACKAGE'; name: string; qty: number; price: number }
export type CustomerOrder = {
  id: number; orderNo: string; orderType: string; patientId?: number; customerName: string; phone?: string; address?: string
  channel: string; status: string; scheduledAt?: string; assignedTo?: string; total: number; notes?: string; refId?: number
  createdAt: string; items: OrderLine[]
}
export type LabPackage = { id?: number; code: string; name: string; description?: string; price: number; active: boolean; testIds: number[] }
export type DataField = { key: string; label: string; column: string; type: string; required: boolean; example: string; aliases: string[] }
export type DataEntity = { key: string; label: string; module: string; keyField: string; description: string; fields: DataField[] }
export type ImportResult = { total: number; inserted: number; updated: number; skipped: number; dryRun: boolean; errors: { row: number; field?: string; message: string }[] }
export type SearchHit = { type: string; title: string; subtitle?: string; link: string }
export type Ward = { id: number; name: string; wardType: string; floor?: string; dailyRate: number }
export type Bed = {
  id: number; wardId: number; wardName: string; wardType: string; bedNo: string; status: string; dailyRate: number
  admissionId?: number; patientName?: string; admNo?: string; admittedAt?: string
}
export type Admission = {
  id: number; admNo: string; patientId: number; patientName: string; uhid: string; gender?: string; dob?: string; doctorId?: number
  doctorName?: string; bedId?: number; bedNo?: string; wardName?: string; dailyRate?: number; admittedAt: string; reason?: string
  diagnosis?: string; status: string; deposit: number; dischargedAt?: string; dischargeType?: string; dischargeSummary?: string
  invoiceId?: number; days: number; bedCharges: number; otherCharges: number
}
export type IpdNote = { id: number; at: string; noteType: string; body?: string; vitals?: string; author?: string }
export type IpdCharge = { id: number; at: string; description: string; qty: number; rate: number; amount: number; category: string }
export type AdmissionDetail = { admission: Admission; notes: IpdNote[]; charges: IpdCharge[]; beds: Row[] }
export type Campaign = { id?: number; name: string; channel: string; audience: string; message: string; status: string; recipients: number; sentAt?: string; createdAt?: string }
export type Staff = { id?: number; empCode?: string; fullName: string; designation: string; department: string; phone?: string; email?: string; joinDate?: string; salary: number; active: boolean }
export type Shift = { id?: number; code: string; name: string; startTime: string; endTime: string; color: string }
export type LeaveReq = { id: number; staffId: number; staffName: string; fromDate: string; toDate: string; leaveType: string; reason?: string; status: string }
export type Insurer = { id?: number; name: string; kind: string; contact?: string; phone?: string; email?: string; active: boolean }
export type Claim = {
  id: number; claimNo: string; patientId: number; patientName: string; uhid: string; insurerId: number; insurerName: string; insurerKind: string
  policyNo?: string; memberId?: string; admissionId?: number; admNo?: string; invoiceId?: number; invoiceNo?: string; claimType: string; status: string
  preauthAmount: number; approvedAmount: number; claimedAmount: number; settledAmount: number; notes?: string; createdAt: string; updatedAt: string
}
export type AiDraft = { text: string; engine: string; review: string }
export type TenantRow = {
  id: string; name: string; slug: string; edition: string; plan: string; status: string; seats: number; mrr: number
  listMrr: number; discountMrr: number; billingCycle: string; couponCode?: string; source: string; phone?: string
  contactEmail?: string; city?: string; trialEnds?: string; notes?: string; createdAt: string
  users: number; patients: number; appointments30d: number; modulesOn: number
}
export type TenantDetail = {
  tenant: TenantRow; modules: (Module & { licensed: boolean })[]; admins: User[]; revenue30d: number; doctors: number
  config: Record<string, string>; redemptions: Row[]
}
export type Plan = {
  code: string; name: string; price: number | null; unit: string; description: string; features?: string
  trialDays: number; selfServe: boolean; active: boolean; sortOrder: number
}
export type Coupon = {
  id?: number; code: string; description?: string; discountType: 'PERCENT' | 'FLAT'; discountValue: number
  duration: 'ONCE' | 'REPEATING' | 'FOREVER'; durationMonths?: number | null; appliesTo?: string | null; minSeats: number
  maxRedemptions?: number | null; redeemedCount: number; validFrom?: string | null; validTo?: string | null
  newCustomersOnly: boolean; active: boolean; createdAt?: string
}
export type Quote = {
  plan: string; planName: string; seats: number; unit: string; cycle: string; listMonthly: number; cycleDiscount: number
  couponDiscount: number; firstMonth: number; mrr: number; billedPerCycle: number; couponCode?: string; couponValid: boolean
  couponMessage?: string; couponSummary?: string; couponMonths?: number | null
}
export type Theme = {
  id?: number; name: string; description?: string; primaryColor: string; accentColor: string; sidebar: string; mode: string
  font: string; radius: number; isDefault: boolean; active: boolean; sortOrder: number
}
export type PlatformOverview = {
  customers: number; active: number; trial: number; suspended: number; mrr: number; arr: number; seats: number
  patients: number; appointments30d: number; gmv30d: number; newLeads: number; discounts: number; trialPipeline: number
  selfSignups: number; activeCoupons: number
  mrrByEdition: { label: string; value: number }[]; signups: { month: string; sales: number; self: number }[]
  trialsEnding: TenantRow[]; recent: TenantRow[]
}
export type NewTenant = {
  name: string; slug?: string; edition: string; plan: string; seats: number; mrr?: number; city?: string; phone?: string
  adminName?: string; adminEmail: string; adminPassword?: string; trialDays: number; leadId?: number
  billingCycle?: string; couponCode?: string; themeId?: number
}
export type Signup = {
  organisation: string; slug?: string; edition: string; plan: string; seats: number; billingCycle: string; couponCode?: string
  city?: string; phone?: string; fullName: string; email: string; password: string; themeId?: number; acceptTerms: boolean
}
export type Module = { code: string; name: string; description: string; enabled: boolean; licensed?: boolean }
export type Patient = {
  id: number; uhid: string; fullName: string; gender?: string; dob?: string; dobApprox?: boolean; phone?: string; email?: string
  bloodGroup?: string; address?: string; city?: string; pincode?: string; allergies?: string; abhaNo?: string
  emergencyName?: string; emergencyPhone?: string; idProof?: string; referredBy?: string
  familyId?: number | null; familyName?: string | null; relation?: string | null; createdAt?: string
}
/** Patient form payload: age can stand in for date of birth; familyOf joins that patient's family. */
export type PatientInput = Partial<Omit<Patient, 'id' | 'uhid'>> & { age?: number | null; familyOf?: number | null }
export type FamilyView = {
  patient: Patient; members: Patient[]; samePhone: Patient[]
  log: { field: string; old_value?: string; new_value?: string; note?: string; changed_by?: string; changed_at: string }[]
}
export type FieldMode = 'HIDDEN' | 'OPTIONAL' | 'REQUIRED'
export type FieldRule = { key: string; label: string; mode: FieldMode }
export type BookingInput = {
  patientId?: number | null; doctorId: number; apptDate: string; startTime: string; durationMin?: number; reason?: string
  guestName?: string; guestPhone?: string; guestGender?: string; guestAge?: number | null; guestEmail?: string
}
export type Doctor = { id?: number; fullName: string; specialty: string; qualification?: string; fee: number; color: string; bio?: string; active: boolean }
export type Service = { id?: number; code: string; name: string; category: string; price: number; taxPct: number }
export type Branch = { id: number; name: string; city: string }
export type Appointment = {
  id: number; patientId?: number | null; patientName: string; uhid?: string | null; phone?: string; doctorId: number; doctorName: string
  doctorColor: string; apptDate: string; startTime: string; durationMin: number; status: string; source: string; reason?: string
  /** false = a booking not yet linked to a patient record (registered at check-in) */
  registered: boolean; guestGender?: string; guestAge?: number; guestEmail?: string; familyMatches?: number | null
}
export type QueueDef = { id: number; code: string; name: string; waiting: number; servedToday: number; avgWaitMin: number | null }
export type Token = { id: number; tokenNo: string; patientId?: number; patientName: string; priority: number; status: string; issuedAt: string; calledAt?: string }
export type RxItem = { id?: number; drug: string; dose?: string; frequency?: string; duration?: string; instructions?: string }
export type Encounter = {
  id: number; patientId: number; patientName: string; uhid: string; doctorId: number; doctorName: string; appointmentId?: number
  visitAt: string; complaints?: string; vitals: Record<string, string>; diagnosis?: string; notes?: string; advice?: string
  followUp?: string; status: string; prescription: RxItem[]
}
export type InvoiceItem = { id?: number; description: string; qty: number; unitPrice: number; taxPct: number; amount?: number }
export type Invoice = {
  id: number; invoiceNo: string; patientId: number; patientName: string; uhid: string; invoiceDate: string
  subtotal: number; discount: number; tax: number; total: number; paid: number; status: string
}
export type InvoiceDetail = { invoice: Invoice; items: InvoiceItem[]; payments: { id: number; amount: number; method: string; paidAt: string }[] }
/** One batch of a medicine. Rows with the same SKU are batches of one medicine. qty is in units; MRP and purchase rate are per pack. */
export type StockItem = {
  id?: number; sku: string; name: string; category: string; batch?: string; expiry?: string; qty: number; reorderLevel: number; mrp: number
  genericName?: string; manufacturer?: string; packSize?: number; hsn?: string; gstPct?: number; schedule?: string; rack?: string
  purchaseRate?: number; barcode?: string; active?: boolean
}
export type LabTest = {
  id: number; code: string; name: string; sample: string; price: number; unit?: string; refLow?: number; refHigh?: number
  category: string; tatHours: number; active: boolean
}
export type LabOrderItem = {
  id: number; testId: number; code: string; name: string; unit?: string; refLow?: number; refHigh?: number; result?: string
  flag?: string; price: number; tatHours: number
}
export type LabOrder = {
  id: number; orderNo: string; patientId: number; patientName: string; uhid: string; gender?: string; dob?: string
  doctorName?: string; status: string; priority: string; orderedAt: string; collectedAt?: string; resultedAt?: string
  verifiedAt?: string; invoiceId?: number; items: LabOrderItem[]
}
export type Section = { type: string; heading?: string; sub?: string; cta?: string; items?: Record<string, string>[] }
export type Page = { id?: number; slug: string; title: string; body?: string; status: string; sections: Section[] }
export type TimelineEvent = { type: string; at: string; title: string; detail?: string; status?: string; refId: number }
export type Lead = {
  id: number; fullName: string; email: string; phone?: string; organisation?: string; segment?: string; size?: string
  message?: string; status: string; createdAt: string
}
export type Dashboard = {
  appointmentsToday: number; completedToday: number; patientsTotal: number; newPatientsToday: number; queueWaiting: number
  labPending: number; lowStock: number; revenueToday: number; outstanding: number
  revenueWeek: { day: string; amount: number }[]; byDoctor: { label: string; value: number }[]
  byStatus: { label: string; value: number }[]; paymentMix: { label: string; value: number }[]
}

export type OtTheatre = { id: number; code: string; name: string; theatreType: string; status: string; active: boolean; dayStart: string; dayEnd: string; currentCase?: string; currentPatient?: string }
export type OtProcedure = {
  id?: number; code: string; name: string; specialty: string; durationMin: number; anaesthesia: string
  otCharge: number; surgeonFee: number; anaesthetistFee: number; assistantFee: number; taxPct: number
  /** JSON list of extra charge lines: [{"name": "...", "amount": 0}] */
  extras?: string | null; active: boolean
}
export type OtChecklistGroup = { phase: 'preop' | 'signIn' | 'timeOut' | 'signOut'; title: string; when: string; items: { key: string; label: string; required: boolean }[] }
export type OtNoteField = { key: string; label: string; type: 'text' | 'textarea' | 'number' | 'yesno'; visible: boolean; builtin: boolean }
export type OtSettings = {
  checklist: OtChecklistGroup[]; anaesthesiaTypes: string[]; theatreTypes: string[]; consentEn: string; consentHi: string
  noteFields: OtNoteField[]; casePrefix: string; caseDigits: number
}
export type OtCase = {
  id: number; caseNo: string; patientId: number; patientName: string; uhid: string; gender?: string; dob?: string; allergies?: string; bloodGroup?: string
  admissionId?: number; admNo?: string; theatreId: number; theatreName: string; procedureId?: number; procedureName: string
  surgeonId: number; surgeonName: string; assistantId?: number; assistantName?: string; anaesthetistId?: number; anaesthetistName?: string
  team?: string; anaesthesia?: string; priority: string; scheduledAt: string; durationMin: number; status: string
  preOpDiagnosis?: string; postOpDiagnosis?: string; checklist?: string; wheelInAt?: string; startAt?: string; endAt?: string
  wheelOutAt?: string; doneAt?: string; findings?: string; procedureNotes?: string; implants?: string; bloodLossMl?: number
  complications?: string; postOpOrders?: string; cancelReason?: string; billed: boolean; invoiceId?: number; createdAt: string
  /** JSON object with the hospital's own note fields */
  customFields?: string | null
}
export type OtConsumable = { id: number; itemId?: number; name: string; qty: number; rate: number; amount: number; at: string }
export type OtCharge = { description: string; qty: number; rate: number; amount: number; taxPct: number; tax: number }
export type OtDetail = { case: OtCase; checklist: Record<string, boolean>; consumables: OtConsumable[]; charges: OtCharge[] }
export type OtCaseInput = {
  patientId?: number; admissionId?: number | null; theatreId?: number; procedureId?: number | null; procedureName?: string; surgeonId?: number
  assistantId?: number | null; anaesthetistId?: number | null; team?: string; anaesthesia?: string; priority?: string
  scheduledAt?: string; durationMin?: number; preOpDiagnosis?: string
}
export type OtNotes = Pick<OtCase, 'postOpDiagnosis' | 'findings' | 'procedureNotes' | 'implants' | 'bloodLossMl' | 'complications' | 'postOpOrders' | 'team' | 'anaesthesia'> & { custom?: Record<string, unknown> }
export type OtDashboard = {
  today: number; done: number; inProgress: number; waiting: number; emergencies: number; unbilled: number
  theatres: { theatre: string; status: string; minutes: number; workingMinutes: number; utilisation: number; cases: number }[]
  avgStartDelayMin: number | null; cancelled30d: number; bySurgeon: { label: string; value: number }[]
}

export const api = {
  login: (email: string, password: string) => post<{ token?: string; user?: User; mustChangePassword?: boolean; mfaRequired?: boolean; mfaToken?: string }>('/auth/login', { email, password }),
  loginMfa: (mfaToken: string, code: string) => post<{ token: string; user: User; mustChangePassword?: boolean }>('/auth/login/mfa', { mfaToken, code }),
  forgot: (email: string) => post<{ message: string }>('/auth/forgot', { email }),
  forgotReset: (email: string, code: string, newPassword: string) => post<{ ok: boolean }>('/auth/forgot/reset', { email, code, newPassword }),
  mfaStatus: () => get<{ enabled: boolean; backupCodesLeft: number }>('/auth/mfa'),
  mfaSetup: () => post<{ secret: string; uri: string }>('/auth/mfa/setup', {}),
  mfaEnable: (code: string) => post<{ enabled: boolean; backupCodes: string[] }>('/auth/mfa/enable', { code }),
  mfaDisable: (code: string) => post<{ enabled: boolean }>('/auth/mfa/disable', { code }),
  notifications: () => get<{ unread: number; items: Note[] }>('/notifications'),
  readNotes: (keys: string[]) => post<{ unread: number; items: Note[] }>('/notifications/read', keys),
  audit: (q: { from: string; to: string; user?: string; entity?: string; q?: string }) =>
    get<AuditRow[]>('/audit?' + new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString()),
  attachments: (entity: string, entityId: number) => get<FileAttachment[]>(`/attachments?entity=${entity}&entityId=${entityId}`),
  uploadAttachment: async (entity: string, entityId: number, file: File, note?: string) => {
    const fd = new FormData(); fd.append('file', file)
    const token = getToken()
    const r = await fetch(`${API}/attachments?entity=${entity}&entityId=${entityId}${note ? '&note=' + encodeURIComponent(note) : ''}`,
      { method: 'POST', body: fd, headers: token ? { Authorization: 'Bearer ' + token } : {} })
    if (!r.ok) { let m = r.statusText; try { m = (await r.json()).message ?? m } catch { /* */ } throw new ApiError(r.status, m) }
    return r.json() as Promise<FileAttachment[]>
  },
  deleteAttachment: (id: number) => req<{ ok: boolean }>(`/attachments/${id}`, { method: 'DELETE' }),
  /** Opens / downloads a protected file (attachment or PDF) with the session token. */
  openFile: async (path: string, download?: string) => {
    const token = getToken()
    const r = await fetch(API + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} })
    if (!r.ok) { let m = r.statusText; try { m = (await r.json()).message ?? m } catch { /* */ } throw new ApiError(r.status, m) }
    const url = URL.createObjectURL(await r.blob())
    const a = document.createElement('a'); a.href = url
    if (download) a.download = download; else a.target = '_blank'
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  },
  billLink: (pdfPath: string) => get<{ path: string }>(pdfPath + '/link'),
  fileBase64: async (path: string) => {
    const token = getToken()
    const r = await fetch(API + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} })
    if (!r.ok) throw new ApiError(r.status, 'Could not make the PDF')
    const b = new Uint8Array(await r.arrayBuffer())
    let bin = ''; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000))
    return btoa(bin)
  },
  messagingSettings: () => get<MessagingSettings>('/messaging/settings'),
  saveMessaging: (v: Record<string, string>) => put<MessagingSettings>('/messaging/settings', v),
  testMessaging: (channel: string, to: string) => post<{ status: string; error?: string }>('/messaging/test', { channel, to }),
  sendMessage: (m: { channel: 'EMAIL' | 'SMS'; to: string; subject?: string; body: string; attach?: string; attachId?: number; context?: string }) =>
    post<{ id: number; status: string; error?: string }>('/messaging/send', m),
  outbox: () => get<OutboxMessage[]>('/messaging/messages'),
  retryMessage: (id: number) => post<{ status: string }>(`/messaging/messages/${id}/retry`, {}),
  paymentSettings: () => get<PaymentSettings>('/payments/settings'),
  savePayments: (v: Partial<PaymentSettings>) => put<PaymentSettings>('/payments/settings', v),
  paymentLinks: (kind: string, refId: number) => get<PaymentLink[]>(`/payments/links?kind=${kind}&refId=${refId}`),
  createPaymentLink: (kind: string, refId: number) => post<PaymentLink>('/payments/links', { kind, refId }),
  refreshPaymentLink: (id: number) => post<PaymentLink>(`/payments/links/${id}/refresh`, {}),
  apiKeys: () => get<ApiKeyRow[]>('/developer/keys'),
  createApiKey: (name: string, scope: string) => post<{ key: string; keys: ApiKeyRow[] }>('/developer/keys', { name, scope }),
  revokeApiKey: (id: number) => req<ApiKeyRow[]>(`/developer/keys/${id}`, { method: 'DELETE' }),
  webhooks: () => get<WebhookInfo>('/developer/webhooks'),
  addWebhook: (url: string, events: string[]) => post<WebhookInfo>('/developer/webhooks', { url, events }),
  updateWebhook: (id: number, url: string, events: string[], active: boolean) => put<WebhookInfo>(`/developer/webhooks/${id}`, { url, events, active }),
  deleteWebhook: (id: number) => req<WebhookInfo>(`/developer/webhooks/${id}`, { method: 'DELETE' }),
  testWebhook: (id: number) => post<WebhookInfo>(`/developer/webhooks/${id}/test`, {}),
  online: {
    settings: () => get<OnlineSettings>('/online/settings'),
    save: (v: Partial<OnlineSettings> & { backupPassword?: string }) => put<OnlineSettings>('/online/settings', v),
    check: () => post<{ current: string; latest: string; notes: string; available: boolean }>('/online/updates/check', {}),
    download: () => post<{ downloaded: string; canInstall: boolean }>('/online/updates/download', {}),
    install: () => post<{ restarting: boolean; version: string }>('/online/updates/install', {}),
    backupNow: () => post<{ ok: boolean; size: number }>('/online/backup/now', {}),
    backups: () => get<{ id: number; installation_id: string; file_name: string; size_bytes: number; created_at: string }[]>('/online/backup/list'),
    restore: (id: number, password: string) => post<{ ok: boolean; message: string }>(`/online/backup/restore/${id}`, { password }),
  },
  changePassword: (currentPassword: string, newPassword: string) => post<{ ok: boolean }>('/auth/password', { currentPassword, newPassword }),
  resetUserPassword: (id: number) => post<{ email: string; tempPassword: string }>(`/users/${id}/reset-password`),
  securityEvents: () => get<{ event: string; user_email?: string; detail?: string; by_user?: string; created_at: string }[]>('/security-events'),
  recovery: {
    request: () => post<RecoveryRequest>('/public/recovery/request'),
    apply: (key: string, userId: number, newPassword: string) => post<{ ok: boolean; email: string }>('/public/recovery/apply', { key, userId, newPassword }),
  },
  whatsapp: {
    settings: () => get<WhatsAppSettings>('/whatsapp/settings'),
    save: (s: Partial<WhatsAppSettings>) => put<WhatsAppSettings>('/whatsapp/settings', s),
    connection: () => get<{ state: string; message?: string }>('/whatsapp/connection'),
    connect: (pairPhone?: string) => post<{ qr: string; pairingCode: string; state: string }>('/whatsapp/connection', { pairPhone: pairPhone ?? '' }),
    disconnect: () => req<{ state: string }>('/whatsapp/connection', { method: 'DELETE' }),
    send: (m: WhatsAppSendInput) => post<WhatsAppResult>('/whatsapp/send', m),
    messages: (patientId?: number) => get<WhatsAppMessage[]>('/whatsapp/messages' + (patientId ? `?patientId=${patientId}` : '')),
    sendBulk: (b: { recipients: { phone: string; name?: string; patientId?: number }[]; text: string; context?: string }) =>
      post<{ mode: 'LINK' | 'EVOLUTION'; queued: number; items: { id: number; phone: string; name?: string; link: string }[]; skipped: string[] }>('/whatsapp/send-bulk', b),
    retry: (id: number) => post<{ id: number; status: string }>(`/whatsapp/messages/${id}/retry`, {}),
  },
  me: () => get<User>('/auth/me'),
  logout: () => post<unknown>('/auth/logout'),

  config: () => get<Record<string, string>>('/config'),
  saveConfig: (v: Record<string, string>) => put<Record<string, string>>('/config', v),
  modules: () => get<Module[]>('/modules'),
  toggleModule: (code: string, enabled: boolean) => put<Module[]>(`/modules/${code}`, { enabled }),
  dashboard: () => get<Dashboard>('/dashboard'),

  branches: () => get<Branch[]>('/masters/branches'),
  doctors: () => get<Doctor[]>('/masters/doctors'),
  saveDoctor: (d: Doctor) => post<Doctor[]>('/masters/doctors', d),
  services: () => get<Service[]>('/masters/services'),
  saveService: (s: Service) => post<Service[]>('/masters/services', s),

  patients: (q = '') => get<Patient[]>('/patients?q=' + encodeURIComponent(q)),
  patient: (id: number) => get<Patient>(`/patients/${id}`),
  timeline: (id: number) => get<{ patient: Patient; events: TimelineEvent[]; outstanding: number; visits: number }>(`/patients/${id}/timeline`),
  addPatient: (p: PatientInput) => post<Patient>('/patients', p),
  updatePatient: (id: number, p: PatientInput) => put<Patient>(`/patients/${id}`, p),
  patientsByPhone: (phone: string) => get<Patient[]>('/patients/by-phone?phone=' + encodeURIComponent(phone)),
  family: (id: number) => get<FamilyView>(`/patients/${id}/family`),
  joinFamily: (id: number, familyOf: number, relation: string) => post<FamilyView>(`/patients/${id}/family`, { familyOf, relation }),
  changePhone: (id: number, phone: string, scope: 'ONE' | 'FAMILY', note?: string) => post<FamilyView>(`/patients/${id}/phone`, { phone, scope, note }),
  separate: (id: number, phone?: string | null, note?: string) =>
    post<FamilyView>(`/patients/${id}/separate`, phone === undefined ? { note } : { phone: phone ?? '', note }),
  fields: () => get<Record<string, FieldRule[]>>('/fields'),
  setField: (form: string, key: string, mode: FieldMode) => put<Record<string, FieldRule[]>>('/fields', { form, key, mode }),
  publicBookingFields: () => get<Record<string, FieldMode>>('/public/fields/booking'),

  appointments: (date: string, doctorId?: number) => get<Appointment[]>(`/appointments?date=${date}${doctorId ? '&doctorId=' + doctorId : ''}`),
  patientAppointments: (patientId: number) => get<Appointment[]>(`/appointments?patientId=${patientId}`),
  book: (a: BookingInput) => post<Appointment>('/appointments', a),
  apptMatches: (id: number) => get<{ appointment: Appointment; samePhone: Patient[]; sameName: Patient[] }>(`/appointments/${id}/matches`),
  registerAppt: (id: number, body: { patientId?: number; patient?: PatientInput; checkIn?: boolean }) =>
    post<Appointment>(`/appointments/${id}/register`, body),
  apptStatus: (id: number, status: string) => put<Appointment>(`/appointments/${id}/status`, { status }),
  slots: (doctorId: number, date: string) => get<string[]>(`/public/slots?doctorId=${doctorId}&date=${date}`),

  queues: () => get<QueueDef[]>('/queues'),
  tokens: (id: number) => get<Token[]>(`/queues/${id}/tokens`),
  issue: (id: number, patientName: string, priority: number) => post<Token>(`/queues/${id}/tokens`, { patientName, priority }),
  callNext: (id: number) => post<Token[]>(`/queues/${id}/call-next`),
  tokenStatus: (tokenId: number, status: string) => put<unknown>(`/queues/tokens/${tokenId}`, { status }),

  encounters: (patientId?: number) => get<Encounter[]>('/encounters' + (patientId ? `?patientId=${patientId}` : '')),
  encounter: (id: number) => get<Encounter>(`/encounters/${id}`),
  openEncounter: (appointmentId: number) => post<Encounter>(`/encounters/from-appointment/${appointmentId}`),
  saveEncounter: (id: number, e: Partial<Encounter>) => put<Encounter>(`/encounters/${id}`, e),
  signEncounter: (id: number) => post<Encounter>(`/encounters/${id}/sign`),

  invoices: (status?: string) => get<Invoice[]>('/invoices' + (status ? `?status=${status}` : '')),
  invoice: (id: number) => get<InvoiceDetail>(`/invoices/${id}`),
  createInvoice: (b: { patientId: number; items: InvoiceItem[]; discount: number; payNow: number; method: string }) =>
    post<InvoiceDetail>('/invoices', b),
  pay: (id: number, amount: number, method: string) => post<InvoiceDetail>(`/invoices/${id}/payments`, { amount, method }),

  inventory: () => get<StockItem[]>('/inventory'),
  saveStock: (i: StockItem) => post<StockItem[]>('/inventory', i),
  adjustStock: (id: number, delta: number, ref?: string) => post<StockItem[]>(`/inventory/${id}/adjust`, { delta, ref }),

  labTests: () => get<LabTest[]>('/lab/tests'),
  labOrders: (patientId?: number) => get<LabOrder[]>('/lab/orders' + (patientId ? `?patientId=${patientId}` : '')),
  createLabOrder: (patientId: number, doctorId: number | null, testIds: number[], priority = 'ROUTINE', packageIds: number[] = []) =>
    post<LabOrder>('/lab/orders', { patientId, doctorId, testIds, priority, packageIds }),
  labStatus: (id: number, status: string) => put<LabOrder>(`/lab/orders/${id}/status`, { status }),
  labResults: (id: number, results: { itemId: number; result: string }[]) => put<LabOrder>(`/lab/orders/${id}/results`, results),

  pages: () => get<Page[]>('/cms/pages'),
  savePage: (p: Page) => put<Page>('/cms/pages', p),

  aiSummary: (patientId: number) => get<{ points: string[]; engine: string }>(`/ai/patient-summary/${patientId}`),
  rxCheck: (patientId: number, drugs: string[]) => post<string[]>('/ai/rx-check', { patientId, drugs }),

  publicSite: (slug: string) => get<{ config: Record<string, string>; page: Page; doctors: Doctor[] }>(`/public/site/${slug}`),
  publicBook: (b: { fullName: string; phone?: string; doctorId: number; date: string; time: string; reason?: string; gender?: string; age?: number | null; email?: string }) =>
    post<{ appointmentId: number; doctor: string; date: string; time: string }>('/public/book', b),
  publicBoard: () => get<{ queue: QueueDef; tokens: Token[] }[]>('/public/queues'),
  publicConfig: () => get<Record<string, string>>('/public/config'),
  requestDemo: (l: Partial<Lead>) => post<{ status: string }>('/public/leads', l),

  permissions: () => get<Perms>('/auth/permissions'),
  users: () => get<UserRow[]>('/users'),
  createUser: (u: UserForm) => post<{ users: UserRow[]; email: string; tempPassword: string }>('/users', u),
  updateUser: (id: number, u: UserForm) => put<UserRow[]>(`/users/${id}`, u),
  roles: () => get<RoleInfo[]>('/roles'),
  createRole: (name: string, copyFrom?: string) => post<RoleInfo[]>('/roles', { name, copyFrom }),
  deleteRole: (code: string) => req<RoleInfo[]>(`/roles/${code}`, { method: 'DELETE' }),
  access: () => get<AccessMatrix>('/access'),
  setAccess: (role: string, module: string, p: Perm) => put<AccessMatrix>(`/access/${role}/${module}`, p),

  i18n: (locale: string) => get<Record<string, string>>(`/public/i18n/${locale}`),
  locales: () => get<{ code: string; name: string; native: string; custom?: string }[]>('/public/i18n'),
  addLocale: (l: { code: string; name: string; native: string }) => post<{ code: string; name: string; native: string; custom?: string }[]>('/i18n/locales', l),
  removeLocale: (code: string) => req<{ code: string; name: string; native: string; custom?: string }[]>(`/i18n/locales/${code}`, { method: 'DELETE' }),
  i18nEditor: (locale: string) => get<{ key: string; english: string; base: string; override: string }[]>(`/i18n/${locale}/editor`),
  saveI18n: (locale: string, overrides: Record<string, string>) => put<Record<string, string>>(`/i18n/${locale}`, overrides),

  reports: () => get<ReportDef[]>('/reports'),
  report: (key: string, from: string, to: string) => get<Report>(`/reports/${key}?from=${from}&to=${to}`),

  pharmacyDashboard: () => get<Row>('/pharmacy/dashboard'),
  rxQueue: () => get<RxCandidate[]>('/pharmacy/rx-queue'),
  sell: (s: SaleInput) => post<Sale>('/pharmacy/sales', s),
  sales: (from: string, to: string) => get<Sale[]>(`/pharmacy/sales?from=${from}&to=${to}`),
  saleByNo: (no: string) => get<Sale>(`/pharmacy/sales/by-no/${encodeURIComponent(no)}`),
  stockLookup: (code: string) => get<StockItem[]>('/inventory/lookup?code=' + encodeURIComponent(code)),
  substitutes: (sku: string) => get<StockItem[]>('/inventory/substitutes?sku=' + encodeURIComponent(sku)),
  purchaseBills: (from?: string, to?: string, supplierId?: number) =>
    get<PurchaseBill[]>('/pharmacy/purchase-bills?' + (supplierId ? `supplierId=${supplierId}` : `from=${from ?? ''}&to=${to ?? ''}`)),
  savePurchaseBill: (b: { supplierId: number; billNo: string; billDate: string; poId?: number | null; discount: number; notes?: string; paidNow?: number; payMethod?: string; lines: BillLine[] }) =>
    post<PurchaseBill>('/pharmacy/purchase-bills', b),
  supplierDues: () => get<SupplierDue[]>('/pharmacy/supplier-dues'),
  supplierLedger: (id: number) => get<Row & { bills: Row[]; payments: Row[]; returns: Row[]; due?: number; billed?: number; paid?: number; returned?: number }>(`/pharmacy/suppliers/${id}/ledger`),
  paySupplier: (p: { supplierId: number; invoiceId?: number | null; amount: number; method: string; ref?: string; paidOn?: string }) => post<Row>('/pharmacy/supplier-payments', p),
  pharmacyReturns: (from: string, to: string) => get<PharmacyReturn[]>(`/pharmacy/returns?from=${from}&to=${to}`),
  returnSale: (saleId: number, r: { lines: { saleItemId: number; qty: number }[]; refundMethod: string; reason?: string }) =>
    post<{ returnNo: string; total: number; refund: number; offDue: number; refundMethod: string; sale: Sale }>(`/pharmacy/returns/sale/${saleId}`, r),
  returnToSupplier: (r: { supplierId: number; lines: { itemId: number; qty: number }[]; reason?: string }) => post<{ returnNo: string; total: number }>('/pharmacy/returns/supplier', r),
  writeOff: (r: { lines: { itemId: number; qty: number }[]; reason?: string }) => post<{ returnNo: string; total: number }>('/pharmacy/returns/expiry', r),
  pharmacyCustomers: (q = '', withDues = false) => get<PharmacyCustomer[]>(`/pharmacy/customers?q=${encodeURIComponent(q)}${withDues ? '&withDues=true' : ''}`),
  pharmacyCustomer: (id: number) => get<{ customer: Row; bills: Row[]; payments: Row[]; regulars: Row[]; due: number }>(`/pharmacy/customers/${id}`),
  collectDue: (id: number, amount: number, method: string, ref?: string) =>
    post<{ customer: Row; bills: Row[]; payments: Row[]; regulars: Row[]; due: number }>(`/pharmacy/customers/${id}/collect`, { amount, method, ref }),
  stockCounts: () => get<StockCount[]>('/pharmacy/stock-counts'),
  stockCount: (id: number) => get<StockCount>(`/pharmacy/stock-counts/${id}`),
  newStockCount: (c: { category?: string; rack?: string; note?: string }) => post<StockCount>('/pharmacy/stock-counts', c),
  saveStockCount: (id: number, counted: Record<string, number | null>) => put<StockCount>(`/pharmacy/stock-counts/${id}`, counted),
  applyStockCount: (id: number) => post<StockCount>(`/pharmacy/stock-counts/${id}/apply`, {}),
  ledger: () => get<StockTxn[]>('/pharmacy/ledger'),

  suppliers: () => get<Supplier[]>('/pharmacy/suppliers'),
  saveSupplier: (s: Supplier) => post<Supplier[]>('/pharmacy/suppliers', s),
  purchaseOrders: () => get<PurchaseOrder[]>('/pharmacy/purchase-orders'),
  createPo: (p: { supplierId: number; expectedDate?: string; notes?: string; items: PoItem[] }) => post<PurchaseOrder>('/pharmacy/purchase-orders', p),
  receivePo: (id: number, lines: { id: number; receivedQty: number; batch?: string; expiry?: string }[]) => post<PurchaseOrder>(`/pharmacy/purchase-orders/${id}/receive`, lines),
  cancelPo: (id: number) => put<PurchaseOrder>(`/pharmacy/purchase-orders/${id}/cancel`, {}),
  reorderSuggestions: () => get<Row[]>('/pharmacy/reorder-suggestions'),
  pharmacyOrders: () => get<CustomerOrder[]>('/pharmacy/orders'),
  createPharmacyOrder: (o: Partial<CustomerOrder>) => post<CustomerOrder>('/pharmacy/orders', o),
  pharmacyOrderStatus: (id: number, status: string, assignedTo?: string) => put<CustomerOrder>(`/pharmacy/orders/${id}/status`, { status, assignedTo }),
  billPharmacyOrder: (id: number, method: string) => post<CustomerOrder>(`/pharmacy/orders/${id}/bill`, { method }),
  labBookings: () => get<CustomerOrder[]>('/lab/bookings'),
  createLabBooking: (o: Partial<CustomerOrder>) => post<CustomerOrder>('/lab/bookings', o),
  labBookingStatus: (id: number, status: string, assignedTo?: string) => put<CustomerOrder>(`/lab/bookings/${id}/status`, { status, assignedTo }),
  collectLabBooking: (id: number) => post<CustomerOrder>(`/lab/bookings/${id}/collect`, {}),
  labPackages: () => get<LabPackage[]>('/lab/packages'),
  saveLabPackage: (p: LabPackage) => post<LabPackage[]>('/lab/packages', p),
  dataEntities: () => get<DataEntity[]>('/data/entities'),
  exportData: (key: string) => get<Row[]>(`/data/${key}/export`),
  importData: (key: string, rows: Record<string, string>[], dryRun: boolean, mode: string) => post<ImportResult>(`/data/${key}/import`, { rows, dryRun, mode }),
  search: (q: string) => get<SearchHit[]>('/search?q=' + encodeURIComponent(q)),
  ot: {
    dashboard: () => get<OtDashboard>('/ot/dashboard'),
    theatres: () => get<OtTheatre[]>('/ot/theatres'),
    saveTheatre: (th: Partial<OtTheatre>) => post<OtTheatre[]>('/ot/theatres', th),
    theatreStatus: (id: number, status: string) => put<OtTheatre[]>(`/ot/theatres/${id}/status`, { status }),
    procedures: () => get<OtProcedure[]>('/ot/procedures'),
    saveProcedure: (p: OtProcedure) => post<OtProcedure[]>('/ot/procedures', p),
    cases: (q: { date?: string; from?: string; to?: string; theatreId?: number; patientId?: number }) =>
      get<OtCase[]>('/ot/cases?' + new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString()),
    case: (id: number) => get<OtDetail>(`/ot/cases/${id}`),
    create: (c: OtCaseInput) => post<OtDetail>('/ot/cases', c),
    update: (id: number, c: OtCaseInput) => put<OtDetail>(`/ot/cases/${id}`, c),
    checklist: (id: number, ticks: Record<string, boolean>) => put<OtDetail>(`/ot/cases/${id}/checklist`, ticks),
    notes: (id: number, n: OtNotes) => put<OtDetail>(`/ot/cases/${id}/notes`, n),
    status: (id: number, status: string, reason?: string) => post<OtDetail>(`/ot/cases/${id}/status`, { status, reason }),
    addConsumable: (id: number, b: { itemId?: number; name?: string; qty: number; rate?: number }) => post<OtDetail>(`/ot/cases/${id}/consumables`, b),
    removeConsumable: (id: number, cid: number) => req<OtDetail>(`/ot/cases/${id}/consumables/${cid}`, { method: 'DELETE' }),
    bill: (id: number) => post<OtDetail>(`/ot/cases/${id}/bill`),
    items: () => get<{ id: number; sku: string; name: string; category: string; batch?: string; qty: number; mrp: number }[]>('/ot/items'),
    settings: () => get<OtSettings>('/ot/settings'),
    saveSettings: (s: Partial<OtSettings>) => put<OtSettings>('/ot/settings', s),
    resetSettings: (part: string) => req<OtSettings>(`/ot/settings/${part}`, { method: 'DELETE' }),
  },
  ipd: {
    dashboard: () => get<Row>('/ipd/dashboard'),
    wards: () => get<Ward[]>('/ipd/wards'),
    saveWard: (w: Record<string, unknown>) => post<Ward[]>('/ipd/wards', w),
    beds: () => get<Bed[]>('/ipd/beds'),
    addBed: (wardId: number, bedNo: string) => post<Bed[]>('/ipd/beds', { wardId, bedNo }),
    bedStatus: (id: number, status: string) => put<Bed[]>(`/ipd/beds/${id}/status`, { status }),
    admissions: (status?: string) => get<Admission[]>('/ipd/admissions' + (status ? `?status=${status}` : '')),
    admission: (id: number) => get<AdmissionDetail>(`/ipd/admissions/${id}`),
    admit: (a: { patientId: number; doctorId?: number; bedId: number; reason?: string; diagnosis?: string; deposit?: number }) => post<AdmissionDetail>('/ipd/admissions', a),
    transfer: (id: number, bedId: number) => post<AdmissionDetail>(`/ipd/admissions/${id}/transfer`, { bedId }),
    note: (id: number, n: { noteType: string; body?: string; vitals?: string }) => post<AdmissionDetail>(`/ipd/admissions/${id}/notes`, n),
    charge: (id: number, c: { description: string; qty: number; rate: number; category: string }) => post<AdmissionDetail>(`/ipd/admissions/${id}/charges`, c),
    removeCharge: (id: number, chargeId: number) => req<AdmissionDetail>(`/ipd/admissions/${id}/charges/${chargeId}`, { method: 'DELETE' }),
    summary: (id: number, summary: string, diagnosis?: string) => put<AdmissionDetail>(`/ipd/admissions/${id}/summary`, { summary, diagnosis }),
    discharge: (id: number, dischargeType: string, summary?: string) => post<AdmissionDetail>(`/ipd/admissions/${id}/discharge`, { dischargeType, summary }),
  },
  crm: {
    audiences: () => get<{ key: string; label: string; count: number }[]>('/crm/audiences'),
    preview: (key: string) => get<Row[]>(`/crm/audiences/${key}`),
    campaigns: () => get<Campaign[]>('/crm/campaigns'),
    saveCampaign: (c: Campaign) => post<Campaign[]>('/crm/campaigns', c),
    send: (id: number) => post<{ queued: number }>(`/crm/campaigns/${id}/send`, {}),
    reminders: () => get<{ appointments: Row[]; followUps: Row[]; outbox: Row[] }>('/crm/reminders'),
    sendReminders: (channel: string) => post<{ queued: number }>('/crm/reminders/send', { channel }),
    feedback: () => get<Row>('/crm/feedback'),
    addFeedback: (f: { patientId?: number; score: number; comment?: string; source?: string }) => post<Row>('/crm/feedback', f),
    requestFeedback: (days: number) => post<{ queued: number }>('/crm/feedback/request', { days }),
  },
  hr: {
    dashboard: () => get<Row>('/hr/dashboard'),
    staff: () => get<Staff[]>('/hr/staff'),
    saveStaff: (s: Staff) => post<Staff[]>('/hr/staff', s),
    shifts: () => get<Shift[]>('/hr/shifts'),
    saveShift: (s: Shift) => post<Shift[]>('/hr/shifts', s),
    roster: (from: string) => get<{ from: string; shifts: Shift[]; staff: Staff[]; entries: Row[] }>(`/hr/roster?from=${from}`),
    setRoster: (staffId: number, date: string, shiftId: number | null) => put<unknown>('/hr/roster', { staffId, date, shiftId }),
    copyWeek: (from: string) => post<{ copied: number }>('/hr/roster/copy-week', { from }),
    attendance: (date: string) => get<Row[]>(`/hr/attendance?date=${date}`),
    mark: (staffId: number, date: string, status: string, checkIn?: string) => put<Row[]>('/hr/attendance', { staffId: String(staffId), date, status, checkIn }),
    leaves: () => get<LeaveReq[]>('/hr/leaves'),
    applyLeave: (l: { staffId: number; fromDate: string; toDate: string; leaveType: string; reason?: string }) => post<LeaveReq[]>('/hr/leaves', l),
    decide: (id: number, status: string) => put<LeaveReq[]>(`/hr/leaves/${id}`, { status }),
    payouts: (from: string, to: string) => get<Row[]>(`/hr/payouts?from=${from}&to=${to}`),
    setShare: (doctorId: number, share: number) => put<unknown>(`/hr/payouts/${doctorId}/share`, { share }),
  },
  insurance: {
    dashboard: () => get<Row>('/insurance/dashboard'),
    insurers: () => get<Insurer[]>('/insurance/insurers'),
    saveInsurer: (i: Insurer) => post<Insurer[]>('/insurance/insurers', i),
    claims: () => get<Claim[]>('/insurance/claims'),
    createClaim: (c: Record<string, unknown>) => post<Claim[]>('/insurance/claims', c),
    updateClaim: (id: number, c: Record<string, unknown>) => put<Claim[]>(`/insurance/claims/${id}`, c),
  },
  ai: {
    status: () => get<{ llm: boolean; model: string; engine: string }>('/ai-services/status'),
    dischargeSummary: (admissionId: number) => post<AiDraft>(`/ai-services/discharge-summary/${admissionId}`, {}),
    patientSummary: (patientId: number) => post<AiDraft>(`/ai-services/patient-summary/${patientId}`, {}),
    draftMessage: (purpose: string, channel: string) => post<AiDraft>('/ai-services/draft-message', { purpose, channel }),
    inventoryForecast: () => get<Row[]>('/ai-services/forecast/inventory'),
    revenueForecast: () => get<{ series: Row[]; trendPerWeek: number; method: string }>('/ai-services/forecast/revenue'),
    noShowRisk: () => get<Row[]>('/ai-services/no-show-risk'),
  },
  labDashboard: () => get<Row>('/lab/dashboard'),
  saveLabTest: (t: Partial<LabTest>) => post<LabTest[]>('/lab/tests', t),
  billLabOrder: (id: number) => post<LabOrder>(`/lab/orders/${id}/bill`),

  license: {
    status: () => get<LicenseState>('/public/license/status'),
    apply: (token: string) => post<LicenseState>('/public/license/apply', { token }),
    setup: (f: SetupInput) => post<LicenseState>('/public/setup', f),
  },
  platform: {
    releases: () => get<Release[]>('/platform/releases'),
    uploadRelease: async (version: string, notes: string, file: File) => {
      const fd = new FormData(); fd.append('file', file); fd.append('version', version); fd.append('notes', notes)
      const token = getToken()
      const r = await fetch(API + '/platform/releases', { method: 'POST', body: fd, headers: token ? { Authorization: 'Bearer ' + token } : {} })
      if (!r.ok) { let m = r.statusText; try { m = (await r.json()).message ?? m } catch { /* */ } throw new ApiError(r.status, m) }
      return r.json() as Promise<Release[]>
    },
    publishRelease: (id: number, published: boolean) => put<Release[]>(`/platform/releases/${id}`, { published }),
    licenses: () => get<{ licenses: IssuedLicense[]; signingKeyReady: boolean; editions: Record<string, string[]> }>('/platform/licenses'),
    issueLicense: (f: IssueLicenseInput) => post<IssuedLicense>('/platform/licenses', f),
    recoveryKey: (installationId: string, requestCode: string, note?: string) =>
      post<{ key: string; rid: string; customer: string; validHours: number }>('/platform/licenses/recovery', { installationId, requestCode, note }),
    resetTenantUser: (tenantId: string, userId: number) => post<{ email: string; tempPassword: string }>(`/platform/tenants/${tenantId}/users/${userId}/reset-password`),
    overview: () => get<PlatformOverview>('/platform/overview'),
    plans: () => get<Plan[]>('/platform/plans'),
    tenants: () => get<TenantRow[]>('/platform/tenants'),
    tenant: (id: string) => get<TenantDetail>(`/platform/tenants/${id}`),
    provision: (t: NewTenant) => post<TenantDetail & { adminEmail: string; tempPassword: string }>('/platform/tenants', t),
    update: (id: string, t: Partial<TenantRow>) => put<TenantDetail>(`/platform/tenants/${id}`, t),
    toggleModule: (id: string, code: string, enabled: boolean) => put<TenantDetail>(`/platform/tenants/${id}/modules/${code}`, { licensed: enabled }),
    applyEdition: (id: string, edition: string) => post<TenantDetail>(`/platform/tenants/${id}/apply-edition`, { edition }),
    leads: () => get<Lead[]>('/platform/leads'),
    leadStatus: (id: number, status: string) => put<Lead[]>(`/platform/leads/${id}`, { status }),
    savePlan: (p: Plan) => post<Plan[]>('/platform/plans', p),
    quote: (q: { plan: string; seats: number; billingCycle?: string; couponCode?: string; mrr?: number; tenantId?: string }) => post<Quote>('/platform/quote', q),
    coupons: () => get<Coupon[]>('/platform/coupons'),
    saveCoupon: (c: Coupon) => post<Coupon[]>('/platform/coupons', c),
    redemptions: (id: number) => get<Row[]>(`/platform/coupons/${id}/redemptions`),
    applyCoupon: (tenantId: string, code: string) => post<TenantDetail>(`/platform/tenants/${tenantId}/coupon`, { code }),
    removeCoupon: (tenantId: string) => req<TenantDetail>(`/platform/tenants/${tenantId}/coupon`, { method: 'DELETE' }),
    themes: () => get<Theme[]>('/platform/themes'),
    saveTheme: (t: Theme) => post<Theme[]>('/platform/themes', t),
    tenantTheme: (tenantId: string, v: Record<string, string>) => put<TenantDetail>(`/platform/tenants/${tenantId}/theme`, v),
    settings: () => get<Record<string, string>>('/platform/settings'),
    saveSettings: (v: Record<string, string>) => put<Record<string, string>>('/platform/settings', v),
    slug: (value: string) => get<{ slug: string; available: boolean }>(`/platform/slug-available?value=${encodeURIComponent(value)}`),
  },

  branding: () => get<Record<string, string>>('/public/platform'),
  themes: () => get<Theme[]>('/public/themes'),
  signupOptions: () => get<{ plans: Plan[]; themes: Theme[]; settings: Record<string, string> }>('/public/signup/options'),
  signupSlug: (value: string) => get<{ slug: string; available: boolean }>(`/public/signup/slug?value=${encodeURIComponent(value)}`),
  signupQuote: (q: { plan: string; seats: number; billingCycle: string; couponCode?: string }) => post<Quote>('/public/signup/quote', q),
  signup: (s: Signup) => post<{ token: string; user: User; slug: string; quote: Quote; trialDays: number }>('/public/signup', s),
}
