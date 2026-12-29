# ePoint Smart Print Portal — Independent Licensing Server

**Publisher:** SK Tech Services & Solutions  
**Runtime:** Node.js ≥ 22.13 / 24 LTS (zero external npm dependencies — uses `node:sqlite`, `node:crypto`, `node:http`/`node:https`).

## Security Model
- **Ed25519 asymmetric signing:** Private key (`data/ed25519-private.pem`) stays strictly on this server (or in `LICENSE_PRIVATE_KEY_PEM` env var). Only the public key is synced into the desktop app (`electron/services/licenseConfig.ts`).
- **Online Revocable vs Offline Permanent:**
  - `online_revocable` (default): Device verifies via HTTPS every **7 days** with a **30-day offline grace period**. Supports admin **Reset Device** and **Revoke License**. Active print jobs are never interrupted by temporary internet loss.
  - `offline_permanent`: Admin enters tester's Device ID and exports a signed `EPOINT1.` token. Works 100% offline forever — **not remotely revocable**.
- **Privacy:** Only hashed activation keys, Device IDs (`EP-XXXX-XXXX-XXXX-XXXX`), app version, and timestamps are stored. Zero documents, Aadhaar/PAN files, or passwords are ever transmitted or logged.

## First-Time Setup (Local or VPS)
1. Initialize the Ed25519 keypair and admin password hash:
   ```powershell
   cd licensing-server
   node setup-admin.mjs
   ```
2. Export **only the public key** into the Electron app:
   ```powershell
   node export-public-key.mjs
   ```
3. Start the server:
   ```powershell
   node server.mjs
   ```
   Open `http://127.0.0.1:8787/admin` locally.

## Production HTTPS Deployment
Deploy `licensing-server/` to any Node 24 host (Render, Railway, Fly.io, or Ubuntu VPS behind Caddy/Nginx TLS):
- Mount a **persistent volume** at `DATA_DIR=/data` (or back up `data/licenses.db` and `data/ed25519-private.pem`).
- Set environment variables from `.env.example` (`NODE_ENV=production`, `TRUST_PROXY=1`, `HOST=0.0.0.0`, `PUBLIC_BASE_URL=https://license.yourdomain.com`, optional `LICENSE_PRIVATE_KEY_PEM`).
- Never commit `data/`, `*.pem`, `*.db`, or `.env`.
- Re-run `export-public-key.mjs` with `PUBLIC_BASE_URL=https://license.yourdomain.com` before building release installers.
