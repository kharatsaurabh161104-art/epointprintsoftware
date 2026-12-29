# ePoint Printing Admin — 15-Day Testing Shop Management System

Standalone **Next.js 15 + TypeScript + Aiven PostgreSQL (`pg`)** admin portal and REST API for managing **ePoint Smart Print Portal** testing shops, Sign Up approvals, 2-PC device binding, and privacy-safe usage analytics.

> Kept strictly separate from the main ePoint website and from future commercial Activation Key licensing (`licensing-server/` / `licenseService.ts`).

---

## 1. Environment Variables

Configure inside gitignored `.env.local` (for local runs) or your HTTPS host (Vercel, Render, Railway, etc.):

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | Aiven PostgreSQL connection URI (`postgres://avnadmin:...@<host>:<port>/defaultdb?sslmode=require`) |
| `DATABASE_CA_CERT` | Optional | Aiven CA certificate PEM (with `\n` escapes) for strict certificate pinning |
| `SESSION_SECRET` | Yes | Random 64-hex secret for HMAC-signed admin session cookies |
| `TRIAL_SIGNING_PRIVATE_KEY_PEM` | Yes (prod) | Ed25519 private key PEM (or gitignored `data/trial-ed25519-private.pem`) |
| `TRIAL_SIGNING_PUBLIC_KEY_PEM` | Yes (prod) | Matching Ed25519 public key PEM |
| `DEFAULT_TRIAL_DAYS` | No | Default trial length (default: `15`) |
| `ONLINE_CHECK_INTERVAL_HOURS` | No | Desktop check interval (default: `6`) |
| `OFFLINE_GRACE_PERIOD_HOURS` | No | Max offline grace window (default: `12`) |
| `MAX_DEVICES_PER_SHOP` | No | Active computer limit per shop (default: `2`) |
| `COOKIE_SECURE` | No | Defaults to `true` in production (`NODE_ENV=production`); set `false` only for local `http://localhost` testing |

---

## 2. Setup & Admin Seeding

```bash
cd ePoint-Printing-Admin
npm install

# Generate Ed25519 signing keys (writes gitignored data/trial-ed25519-*.pem)
npm run keys:generate

# Seed a super admin user into PostgreSQL (idempotent — safe to re-run!)
$env:ADMIN_USERNAME="admin"
$env:ADMIN_EMAIL="admin@example.com"
$env:ADMIN_NAME="ePoint Super Admin"
$env:ADMIN_PASSWORD="StrongPassword123!"
npm run admin:create

# Local dev (http://localhost:3100)
npm run dev

# Production build & start
npm run build
npm run start
```

---

## 3. PostgreSQL Schema (Auto-Created on First Request)

Defined in `src/lib/db.ts`:
1. `admins` — unique `username`, unique `email`
2. `shops` — unique `shop_code`, unique `username`, partial unique `email` (`WHERE email <> ''`), `signup_device_id`, `has_prior_device_trial`
3. `shop_devices` — FK `shops(id) ON DELETE CASCADE`, unique `(shop_id, device_id)`
4. `trial_subscriptions` — FK `shops(id) ON DELETE CASCADE`, unique `shop_id`
5. `usage_events` — retained if shop deleted, JSONB `metadata`
6. `print_job_summaries` — retained if shop deleted, unique `(shop_id, job_short_id)`
7. `activity_logs` — retained if shop deleted, JSONB `metadata`
8. `admin_audit_logs` — retained permanently

---

## 4. REST API Overview

- **Desktop / Public:** `GET /api/health`, `GET /api/desktop/public-key`, `POST /api/desktop/register`, `POST /api/desktop/login`, `POST /api/desktop/verify`, `POST /api/desktop/logout`, `POST /api/desktop/events`.
- **Admin (HttpOnly session cookie):** `POST /api/admin/login`, `POST /api/admin/logout`, `GET /api/admin/me`, `POST /api/admin/change-password`, `GET /api/admin/dashboard`, `GET/POST /api/admin/shops`, `GET/PATCH/DELETE /api/admin/shops/:id`, `POST /api/admin/shops/:id/devices/:deviceId`, `GET /api/admin/shops/:id/report`, `GET /api/admin/shops/:id/export/csv`, `GET /api/admin/shops/:id/export/pdf`, `GET /api/admin/logs`.

---

## 5. Verification

```bash
npm run test:system
```

Starts the compiled Next.js production server against `DATABASE_URL` (PostgreSQL), tests health/schema, Ed25519 signature match, Sign Up / duplicate email / pending approval / approve / reject / prior-trial flagging, 2-PC binding, all 7 modules telemetry, privacy rejection, CSV/PDF exports, block/expire/extend/revoke, password reset, and removes all synthetic test rows cleanly afterward.
