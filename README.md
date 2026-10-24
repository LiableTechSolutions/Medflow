# MedFlow

Unified, modular healthcare platform: clinic, multi-specialty, hospital, lab and pharmacy from one codebase.
Business requirements: see the BRD document (Claude Docs).

## Stack

- **backend/** — Java 21, Spring Boot 3.5 modular monolith, Flyway migrations, H2 (local) or PostgreSQL
- **frontend/** — React 18 + TypeScript (Vite), React Router, Recharts, Lucide icons

## Run locally

Backend (port 8081):

```bash
cd backend
../.tools/apache-maven-3.9.9/bin/mvn -q -DskipTests package
java -jar target/medflow-backend-0.1.0.jar
```

Frontend (Vite picks 5173, or the next free port):

```bash
cd frontend
npm install
npm run dev
```

| URL | What |
| --- | --- |
| `/` | Product landing page (editions, modules, pricing, demo request) |
| `/login` | Staff sign-in |
| `/app` | Staff app (dashboard and all modules) |
| `/site` | Public clinic website with online booking |
| `/display/queue` | Waiting-room TV board |
| `/signup` | Self-service signup wizard (edition → plan & coupon → workspace & theme → account); `?plan=CLINIC&coupon=LAUNCH50` pre-fills |
| `/platform` | Vendor Control Center (super admin): customers, leads, coupons, plans, branding & theme templates, license keys for installed copies |
| `/site?tenant=<slug>` | Any customer's public website (also works for `/display/queue`) |

### Demo accounts (local only)

Created on first start by `DemoUserSeeder`. Password comes from `medflow.demo-password`
in `backend/src/main/resources/application.yml` (default `medflow123`, override with `MEDFLOW_DEMO_PASSWORD`).

| Email | Role | Lands on |
| --- | --- | --- |
| admin@medflow.local | Workspace admin (Demo Clinic) | Clinic dashboard, all modules |
| doctor@medflow.local | Doctor | Clinic dashboard |
| desk@medflow.local | Front desk | Clinic dashboard |
| pharmacy@medflow.local | Pharmacist | Pharmacy dashboard |
| lab@medflow.local | Lab technician | Laboratory dashboard |
| superadmin@medflow.local | Vendor super admin | `/platform` Control Center |

What each non-admin role can see is set in **Settings → Roles & access** and enforced by the API.
A user can hold several roles (primary role + extra roles, e.g. Administrator + Doctor); access is the union of all of them,
and "View as" in the top bar switches the dashboard. Admins can create custom roles (e.g. OT technician) and link a login
to a doctor profile (own OPD list, OT surgeon). The demo doctor login is linked to Dr. Meera Iyer.

### UI tests (Playwright)

Automated browser tests in `frontend/e2e/` click through the real screens against the running backend, using the Microsoft
Edge installed on the machine (no browser download). Start the backend first, then:

```bash
cd frontend
npm run test:ui          # runs all UI tests (~20 s); starts Vite if it isn't running
npm run test:ui:report   # opens the HTML report; failures include a screenshot and a step-by-step trace
```

68 tests in two layers:
- **Screen sweep** (`screens.spec.ts`): every clinic screen and every tab (and all reports) as admin, every menu item for
  doctor / front desk / pharmacist / lab tech, all screens again in Hindi, the public pages, and the vendor console — failing
  on any crash, console error or failed API call.
- **Feature flows**: sign-in and role dashboards; role access and extra roles; booking → register → check-in; family mobile
  number; OT checklist gates and double-booking; billing and payment; pharmacy sale and stock; lab order → result (HIGH) →
  bill; IPD admit → note → charge → discharge; insurance pre-auth; CRM campaign; HR staff and leave; queue token and TV
  board; public website booking and required fields; import (CSV) and export (Excel); website publish; inviting a user who
  then signs in; print templates; self-service signup; vendor customer and coupon creation; module licences; Hindi; filters.

Tests create their own records with unique names (E2E…), so they can run repeatedly on the demo database.

### Installed (offline) edition — Windows installer

A separate build for hospitals that run MedFlow on their own PC without internet: one hospital, license key required,
no website/signup/demo users/vendor console. Build with `powershell -ExecutionPolicy Bypass -File packaging\build-installer.ps1`
(MSI when the WiX Toolset is installed, otherwise a portable `dist\MedFlow\MedFlow.exe`). Keys are issued in the Control
Center → **Licenses (installed)**. Details, license rules and protection: [packaging/README.md](packaging/README.md).

To try the client edition without packaging: `npm run build:client` in `frontend/`, `mvn -Pclient package` in `backend/`, then
`MEDFLOW_PROFILE=client MEDFLOW_DATA=./client-data java -jar target-client/medflow-client.jar`.

### Passwords and WhatsApp

- **Passwords:** everyone can change theirs (key icon in the top bar). Administrators reset staff passwords in Settings →
  Users; the vendor resets cloud customers' users in the Control Center; installed copies have an offline administrator
  recovery with a one-time signed key. A temporary password (new user or reset) must be replaced at the next sign-in.
  Details: [packaging/README.md](packaging/README.md#forgotten-passwords).
- **WhatsApp (module WAP, licensed per plan, switchable in Modules):** its own menu item with Send (one number or a list,
  `{name}` per person), Messages (log, resend, Excel), Templates and Connection. Green WhatsApp buttons on patients,
  appointments, bills and lab reports plus the top-bar icon for any number. Free *click to send* (opens WhatsApp on the
  computer) or a *connected number* through the open-source Evolution API (scan a QR code once); with a connected number
  an outbox keeps messages while there is no internet and sends them when it's back (online and offline editions alike).
- **Pharmacy:** its own menu section — dashboard, **new sale** (keyboard / barcode billing: F2 search, Enter add, F4 save,
  F8 hold; strips sold whole or loose; nearest-expiry batch picked automatically, expired never sold; line and bill
  discounts; GST inside MRP with CGST/SGST; cash / UPI / card / split / credit; substitutes by salt; Schedule H/H1/X need
  the doctor and feed the H1 register; print 80 mm or A5, WhatsApp the bill), prescriptions, orders, **medicines & stock**
  (one row per medicine with its batches: salt, maker, pack size, HSN, GST, schedule, rack, barcode, reorder level;
  low / out / expiring / expired filters; order low stock in one click), **purchases** (supplier bill entry with batch,
  expiry, free packs, rate, MRP, GST, discount, CSV import or from a purchase order), **suppliers** (dues, ledger,
  payments), **returns** (customer return with refund or dues adjustment, return to supplier, expiry / damage write-off),
  **customers & credit** (dues, collect payment, refill and dues reminders on WhatsApp), **stock count** (count a rack,
  apply differences), sales history (return from a bill), stock ledger, and 23 pharmacy reports (GST rate-wise and HSN for
  GSTR-1, GST purchases, profit by medicine / bill, supplier and customer dues, H1/X register, returns, collections …)
  with Excel / CSV / PDF. Workspaces on the **Pharmacy edition**
  see only the pharmacy (patients are "Customers", no clinic menus, only pharmacy reports — enforced by the API).
  Details: [packaging/README.md](packaging/README.md#whatsapp).

### Platform features (all editions)

- **Audit log** (Settings → Audit log, administrators): every change made in the app or through the API — who, when,
  from where, the result, the data sent and, for main records (patients, users, bills, medicines …), the record before
  and after. Passwords, keys and codes are masked.
- **Notifications** (bell in the top bar): low stock, medicines expiring in 30 days, dues, new online bookings, pending
  leave, failed messages and licence warnings, each linking to the screen that fixes it.
- **Files on records:** patients (Files tab), invoices and supplier bills take PDFs, images, Word / Excel (10 MB each),
  stored in `data/attachments/` and covered by backups.
- **PDF bills:** invoices and pharmacy bills download as PDF and can be emailed or attached to WhatsApp.
- **Email & SMS** (Settings → Email & SMS): the clinic's own SMTP account (Gmail, Outlook, Zoho …) and an SMS gateway
  (Fast2SMS, Twilio or any URL-based gateway). Messages wait in an outbox when there is no internet.
- **Forgot password:** "Forgot password?" on the sign-in screen sends a 6-digit code by email or SMS (users' mobile is set
  in Settings → Users). Administrators can still reset anyone's password.
- **Two-step login** (shield icon in the top bar): authenticator-app codes (works offline) with 8 one-time backup codes;
  an administrator's password reset also switches it off.
- **Payments** (Settings → Payments): free UPI QR on any bill with a balance (amount filled in), and optional Razorpay
  payment links sent by SMS / email / WhatsApp; the bill is marked paid when Razorpay confirms (webhook) or on "Check".
- **Developers** (Settings → Developers): API keys (read-only or read & write; header `X-Api-Key`), webhooks signed with
  HMAC-SHA256 (`X-MedFlow-Signature`) for patient, appointment, invoice, pharmacy-sale and payment events, retried with
  back-off. API documentation (OpenAPI) at `/api-docs/ui`.
- **Install as an app (PWA):** on a phone or desktop browser MedFlow offers "Install" (download icon in the top bar). Only
  the app shell is cached; patient data is never stored by the browser.
- **Installed edition online services** (Settings → License → Updates & cloud backup): automatic update check, signed
  update download and one-click install; daily encrypted cloud backup (AES-256, the clinic's own password — the vendor
  can't read it), kept for the last 14 days, restorable on the same or a new PC.

### Reset demo data

Stop the backend and delete `backend/data/`. Migrations and seed data are re-applied on the next start.

### PostgreSQL

```bash
createdb medflow
MEDFLOW_PROFILE=postgres MEDFLOW_DB_PASSWORD=<your password> java -jar target/medflow-backend-0.1.0.jar
```

## Modules (backend packages)

| Package | Module |
| --- | --- |
| `platform` | Tenancy (per-request), auth, role access (`AccessService`), users, config, module registry, masters, i18n service, vendor control center |
| `patient` | Patient master and 360° timeline; families sharing one mobile number (change for one or all, remove, separate a member; every change logged) |
| `appointment` | Scheduling. A booking needs only a name and keeps its own contact details; the person is registered (matched by mobile/name or created) at check-in, which issues a queue token |
| `queue` | Token queues, call-next, TV board feed |
| `opd` | Consultations, vitals, e-prescription, sign-off |
| `billing` | Invoices, discounts, tax, payments |
| `pharmacy` | Inventory, batch/expiry, stock in/out |
| `lab` | Orders, sample workflow, results with range flags |
| `cms` | Pages with JSON sections, public site, online booking |
| `report` | Dashboard KPIs and the report catalog (12 reports) |

Commercial engine (`PricingService`, `TenantProvisioner`): plans live in the `plan` table; quotes apply the yearly discount
(`billing.yearlyDiscountPct`) and coupons (percent/flat; first month, N months or forever; plan, seat, date, usage and
new-customer rules). Sample coupons: `LAUNCH50`, `CLINIC2000`, `IMAPARTNER`.

Data import / export (`DataController`, UI at **Import & export**): patients, doctors, services, lab tests, inventory and
suppliers. Upload Excel/CSV from any system → columns auto-matched (aliases per field) → dry-run check with row errors →
upsert by natural key (UHID/phone, code, SKU/name). Dates accept YYYY-MM-DD, DD/MM/YYYY, DD-MMM-YYYY and MM/YYYY.

Every list uses `app/DataTable.tsx`: global search, per-column filters (text, pick-list, number/date ranges), sorting,
column chooser, saved views (per browser), paging and Excel/CSV export. **Ctrl+K** opens the command bar, which searches
screens, actions and records across all modules the user may access (`/api/v1/search`).

**Label service (translations).** Every label in the app is served by `/api/v1/public/i18n/{locale}`: base bundles in
`backend/src/main/resources/i18n/messages_{code}.json` (the English text is the key; `{0}` marks a value inside a label),
plus each workspace's own wording from **Settings → Language**. In any language other than English, `frontend/src/app/labels.ts`
applies the bundle to every screen; labels without a translation stay English, and patient/clinical data is never translated
(mark an element `data-no-translate` to protect it). Languages:
- *Ship a language with the product:* add it to `i18n/locales.json` and add `messages_{code}.json`.
- *A workspace's own language:* **Settings → Language → Add language**, then translate its labels there.
- *After building new screens:* run `npm run labels` in `frontend/` — new English labels are added to `messages_en.json` and
  appear in Settings → Language, ready to translate. Which fields the website booking, desk booking and patient
registration forms ask for (hidden / optional / required) is set in **Settings → Patient & booking fields** (`FieldRules`, enforced server-side). Print layouts (paper size, letterhead, footer, signature, copies)
are per document type in **Settings → Print templates**.
| `ai` | Patient summary, Rx safety checks, AI Services (`/ai-services`: demand & revenue forecast, no-show risk, Claude drafting) |
| `ipd` | Wards, beds, admission/transfer/discharge, nursing & doctor notes, charges, final bill |
| `license` | Installed edition: signed license keys (Ed25519), installation ID, clock guard, write-block without a valid key, first-run cleanup and setup wizard, daily backups, tray launcher |
| `whatsapp` | WhatsApp module: click-to-send links or Evolution API (QR-linked number), bulk lists, outbox with automatic retry, templates, message log |
| `vendor` | Vendor-only code (Control Center, signup, pricing, provisioning, license issuing) — left out of the installed build |
| `ot` | Operation theatre: theatres, procedure catalogue & rates, surgery schedule (no theatre/surgeon double-booking), WHO safety checklist gating each step, OT notes, consumables from stock, billing to the IPD stay or a day-care invoice, OT dashboard and prints |
| `crm` | Audience campaigns, appointment/follow-up reminders, outbox, NPS feedback |
| `hr` | Staff, shifts, weekly roster, attendance, leave approval, doctor revenue-share payouts |
| `insurance` | Payers (insurer/TPA/govt/corporate), pre-auth → claim → query → settlement |

### Enabling Claude (AI Services)

Drafting (discharge summaries, patient handover summaries, campaign messages) uses the official Anthropic Java SDK with
model `claude-opus-5-5` (override with `medflow.ai.model`). Set `ANTHROPIC_API_KEY` in the backend's environment and
restart. Without it, forecasts and risk scores still work and drafting falls back to structured templates. Requests opt
into server-side refusal fallbacks (`fallbacks: "default"`), and every draft is labelled for clinician review.
