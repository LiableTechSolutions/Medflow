# MedFlow — installed (offline) edition for Windows

One hospital, one installer. The hospital installs MedFlow, enters a license key, creates its own administrator and works
fully offline. There is no product website, no signup, no demo users and no vendor console inside it.

## Build

```powershell
powershell -ExecutionPolicy Bypass -File packaging\build-installer.ps1
```

| Output | When |
| --- | --- |
| `dist\MedFlow-1.0.0.msi` | WiX Toolset installed (see below) |
| `dist\MedFlow\MedFlow.exe` (portable folder, ~180 MB incl. Java) | otherwise, or `-Type app-image` |

The script builds the client web app (`npm run build:client`), the client server (`mvn -Pclient package` — the
`com.medflow.vendor` package is left out), checks the jar has no vendor classes and no private key, then runs `jpackage`
with a bundled Java runtime (nothing else to install on the hospital PC). `-Version 1.1.0` for a new release; the fixed
upgrade code in the script makes a newer MSI replace the old version and keep the data.

**MSI needs the WiX Toolset** (free, Microsoft-backed). Either WiX 3.14 (`candle.exe`/`light.exe` on PATH) or WiX 4/5
(`dotnet tool install --global wix`). JDK 26's `jpackage` works with both.

## What the hospital sees

1. Install → Start menu / desktop "MedFlow". Opening it starts the server, puts an "M" icon in the tray
   (Open MedFlow / Stop MedFlow) and opens the browser. Opening it again just opens the browser. If the port is taken
   by another program, a message explains how to pick another one (no more "Failed to launch JVM").
2. **Setup wizard** (first run only): shows the **installation ID** → they send it to you → you issue a key → they paste
   it → hospital name, city, phone → their own administrator email and password. Setup can't run twice.
3. Normal use. Other PCs on the same network open `http://<server-pc-name>:8780/` (allow port 8780 in Windows Firewall
   on the server PC once). To use another port, create `C:\ProgramData\MedFlow\medflow.properties` with
   `server.port=8790` and restart MedFlow.

Data: `C:\ProgramData\MedFlow\data` (database, `installation.key`, `logs\`, `backups\` — one backup a day, last 14 kept).
Copy the backups to a second disk or USB regularly. Uninstalling MedFlow does not delete the data.

## Licenses

Issue keys in the vendor Control Center → **Licenses (installed)**: customer, installation ID, edition / modules, users,
type (trial / subscription / perpetual), valid until, grace days. Send the key (text starting `MF1.`) by email or
WhatsApp. To renew, open the license → *Renew / change* → new date → send the new key; the hospital pastes it in
**Settings → License** (or in the popup). No internet is needed on the hospital side.

| Status | Hospital can… |
| --- | --- |
| Valid | everything |
| Ends soon (≤ 15 days) | everything; yellow banner |
| Grace (after the end date, up to the grace days) | everything; banner |
| Expired / no key / invalid key / clock turned back | view, print, export; **no changes** (popup asks for a key) |

Protection:
- Keys are signed with the vendor's Ed25519 private key (`vendor-keys/license-private.pem`, never committed, never in the
  installer). The app holds only the public key, so a key can't be forged or edited (modules, users, dates are inside
  the signature).
- A key works only on the installation it names. The installation ID combines a random secret made at first start with
  the PC's Windows machine ID, so copying the data folder to another PC doesn't carry the license.
- Turning the PC clock back is detected (the latest time seen is stored with a machine-bound check). The fix is the right
  date, or a fresh key.
- A key without an installation ID is accepted only for trials of up to 31 days.
- Modules and user count come from the key on every request, not from the database, so editing the database doesn't
  unlock anything.
- There is no super-admin account or vendor screen in the installed edition, and super-admin sign-in is refused.

Limits to be aware of: an offline app on a PC the customer controls can never be made impossible to crack — someone with
admin rights and Java skills could patch the program. Signed keys, device binding and the clock guard stop the ordinary
ways (copying, editing, changing the date). Code obfuscation and online checks (phase 2) raise the bar further.

**Signing key:** keep `vendor-keys/license-private.pem` safe and backed up (password manager / offline copy). If it's
lost you can't issue keys that existing installations accept; if it leaks, anyone can make keys. The cloud server reads
it from `medflow.license.private-key` (default `../vendor-keys/license-private.pem`).

## Forgotten passwords

| Who forgot | What to do |
| --- | --- |
| A staff member | The administrator: **Settings → Users → Reset password**. The user gets a temporary password and must choose a new one at sign-in. |
| An administrator, and another administrator can sign in | The other administrator resets it the same way (keep at least two administrators). |
| The only administrator | Sign-in page → *recover with a key from MedFlow*. The page shows the **installation ID** and a one-time **request code**. You make a recovery key in the Control Center → **Licenses → Admin recovery key** (check the caller first). They paste it and set a new password. Works offline; the key works once, within 24 hours, for that installation and request code only; every recovery is logged. |
| Cloud customer's administrator | Control Center → Customers → the customer → Users → **Reset password**. |

Everyone can change their own password from the key icon in the top bar.

## WhatsApp

**WhatsApp** in the menu (a module: include it in the licence key, switch it on in Modules). Two ways, under Connection
(switch any time):

- **Click to send (default, free).** Every WhatsApp button (patient, appointment, bill, lab report, and the green icon in
  the top bar for any number) opens WhatsApp Desktop or WhatsApp Web on that computer with the number and message filled
  in; staff press Send. Works for numbers that aren't saved anywhere. Needs WhatsApp and internet on that computer only —
  MedFlow itself can stay offline.
- **Connected number (automatic, Evolution API).** The hospital runs [Evolution API](https://doc.evolution-api.com)
  (free, open source; e.g. `docker run -p 8080:8080 -e AUTHENTICATION_API_KEY=<key> atendai/evolution-api`), enters its
  address and key in Settings → WhatsApp, presses **Connect WhatsApp** and scans the QR code with the hospital's phone
  (WhatsApp → Linked devices → Link a device), or uses a pairing code. Messages then go straight out from the hospital's
  own number; if sending fails, staff get a "send by link instead" button. Evolution uses WhatsApp Web under the hood
  (unofficial): fine for patient messages, but don't use it for bulk marketing or the number can be banned. For large
  volumes the official WhatsApp Cloud API (Meta) is the long-term option.

Message texts are editable templates; every message is logged (WhatsApp → Messages). With a connected number the
installed app keeps an **outbox**: messages that can't go out (no internet, gateway down) wait and are sent automatically
when the connection is back; failed ones can be resent. The **Send** tab also sends one message to a list (patients or
pasted numbers, `{name}` filled in per person).

## Pharmacy edition

Issue a licence key with edition **Pharmacy** (modules: customers, pharmacy, billing, reports, WhatsApp). The installed
app then shows only the pharmacy: a Pharmacy menu section, "Customers" instead of patients, the pharmacy dashboard on
start, and only pharmacy reports (23, each downloadable as Excel / CSV or printed / saved as PDF) — counter billing with
GST, batches and expiry, supplier bills, returns, credit customers, stock counts and the Schedule H1 register all work
fully offline.

## Updates and cloud backup (online services)

When the PC has internet the installed app can use the MedFlow server (Settings → License → Updates & cloud backup;
enter the server address once):

- **Updates.** Publish a build in the Control Center → **App releases** (upload `MedFlow-x.y.z-windows.zip`; it is signed
  with the licence key on upload). Installed copies check every 6 hours (or "Check now"), download, verify the signature
  and SHA-256, and install on request: MedFlow closes, the app folder is replaced, and it opens again. Data is not touched.
- **Cloud backup.** Set a backup password and switch on daily backup. The database is encrypted on the PC (AES-256-GCM,
  key from the password) and uploaded with the licence key as proof; the server keeps the last 14 per licence and cannot
  read them. **Restore** downloads a backup, checks the password and replaces the database at the next start (the old
  database is kept beside it as a safety copy). A new PC with a key for the same customer can restore too.

Without internet everything else keeps working; backups and update checks simply wait.

## Next phases

- **Online licence check-in:** automatic renewals and revoking keys while online. Offline keys keep working.
- **Two-way cloud sync:** live sync with the hospital's cloud workspace (multi-branch, mobile access) with offline-first
  conflict handling. Cloud backup / restore (above) is the first step.
