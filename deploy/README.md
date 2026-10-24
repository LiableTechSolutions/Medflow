# Deploying MedFlow (cloud edition)

Same pattern as the Liable Tech site: **UI on Cloudflare Pages**, **API in Docker behind Caddy on an Oracle Cloud
Always Free server**, **database on Neon PostgreSQL**, code on GitHub.

| Part | Code | Runs on | Address (example) | Updated by |
|---|---|---|---|---|
| Web app (React) | `frontend/` | Cloudflare Pages | `https://medflow.liabletech.com` | every `git push` (automatic) |
| API (Spring Boot) | `backend/` | Docker on the Oracle server | `https://medflow-api.liabletech.com` | deploy command (below) |
| HTTPS front door | `deploy/Caddyfile` | Caddy container, same server | ports 80/443 | same command |
| Database | `backend/src/main/resources/db/migration` (Flyway) | Neon (AWS Singapore) | not public | migrations run at API start |

The installed Windows edition is not affected; it is still built with `packaging/build-installer.ps1`.

## One-time setup

### 1. Server
Use a **second** Always Free VM (`VM.Standard.E2.1.Micro`, Ubuntu 24.04, India South) so MedFlow and the Liable
Tech API don't fight over ports 80/443 and 1 GB of memory. Follow sections 4.7–4.8 of the Liable Tech handbook
(security list 80/443, iptables, 2 GB swap, Docker), then:

```bash
git clone https://github.com/LiableTechSolutions/Medflow.git medflow
cd medflow/deploy
cp .env.example .env && nano .env && chmod 600 .env      # Neon details, first admin password, hostnames
mkdir -p secrets                                          # licence signing key (Control Center issues keys)
# from your PC:  scp -i KEY vendor-keys\license-private.pem ubuntu@SERVER_IP:medflow/deploy/secrets/
chmod 600 secrets/license-private.pem
sudo docker compose up -d --build                         # first build ~10 minutes on the 1 GB VM
```

### 2. Database (Neon)
New project `medflow`, region Asia Pacific (Singapore). **Connect** → turn *Connection pooling* **off** → copy the
string into `.env` as shown in `.env.example`. Tables are created by Flyway on the first start.

### 3. DNS (Cloudflare → liabletech.com → DNS)
* `medflow-api` → **A** → server IP, **DNS only** (grey cloud) so Caddy can get its certificate.
* `medflow` → added automatically by Pages in step 4 (proxied).

### 4. Web app (Cloudflare → Workers & Pages → Create → **Continue to Pages** → Import Git repository)

| Setting | Value |
|---|---|
| Production branch | `main` |
| Framework preset | None |
| Root directory | `frontend` (type it — no pasted tabs) |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Environment variables | `NODE_VERSION` = `22`, `VITE_API_BASE` = `https://medflow-api.liabletech.com` |

Then **Custom domains** → `medflow.liabletech.com`. `MEDFLOW_CORS` in `.env` must list exactly this address.

### 5. First sign-in
`https://medflow.liabletech.com/login` → `superadmin@medflow.local` with `MEDFLOW_DEMO_PASSWORD` → change the
password and switch on two-step login. On a public server no demo clinic logins are created, and the API refuses to
start while the development password is set.

## Shipping changes

```powershell
# on your PC
cd frontend; npm run build; cd ..                       # UI builds
cd backend; ..\.tools\apache-maven-3.9.9\bin\mvn.cmd -q package; cd ..   # API compiles, tests pass
git add -A; git commit -m "What changed"; git push       # UI goes live by itself in ~2 minutes

# API: one command
ssh -i $HOME\.ssh\medflow-oracle.key ubuntu@SERVER_IP "cd ~/medflow && git pull && cd deploy && sudo docker compose up -d --build"
curl.exe https://medflow-api.liabletech.com/api/v1/public/health      # {"status":"UP","database":"UP"}
```

Database changes: add a new `V22__….sql` (never edit an applied migration); it runs once on the next API start.

## Keeping it running

* Logs: `sudo docker compose logs --tail 200 api` (in `~/medflow/deploy`).
* Uploaded files and published app releases live in the `deploy_medflow_data` volume; certificates in `deploy_caddy_data`.
  **Never** run `docker compose down -v`.
* Neon can sleep: background jobs only touch the database when something is queued (and once an hour), and the
  connection pool empties after a minute idle. The first request after a quiet period takes a second longer.
* Secrets (`deploy/.env`, `deploy/secrets/`) are never in Git. Keep a copy next to your SSH key.
