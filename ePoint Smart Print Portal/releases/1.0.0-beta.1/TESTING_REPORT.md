# ePoint Smart Print Portal — Testing Report (`1.0.0-beta.1`)

- **Date:** 2026-12-28
- **Publisher:** SK Tech Services & Solutions
- **Installer:** `ePoint-Smart-Print-Portal-Setup.exe` (`165,359,755` bytes)
- **SHA-256:** `AEC589558F9F7B97BDEDF8B5C2E2D007C0C234776CF3A6AABE5BEE111A9747DC`

## 1. Automated Verification Results (PASS)
| Test Suite | Result | Verified Coverage |
|---|---|---|
| `typecheck` + `build:electron` + `build:renderer` | PASS | Zero TypeScript errors; production Vite bundle built cleanly |
| `asar` Security Audit | PASS | Zero `.pdf`, `.pem`, `.env`, `licensing-server`, `admin.json`, or sample HTML files bundled |
| `scripts/test-licensing.mjs` | **9 / 9 PASS** | Server health, `scrypt` admin auth, Ed25519 generation, invalid key rejection, signature tamper rejection, idempotent re-activation, 1-device limit enforcement, admin device reset (`device_reset`), revoke/reinstate, expiry rejection, offline permanent token bound to Device ID, zero client private keys / zero `localStorage` proofs |
| `scripts/test-aadhaar-encryption.mjs` | **7 / 7 PASS** | Detached `ArrayBuffer` guard, unprotected/protected detection, `AAAA0000` validation, wrong-password retry, multi-PDF password isolation |
| `scripts/test-print-quality.mjs` | **6 / 6 PASS** | `maximum` default, DPI validation up to 4800, real driver max DPI (`PrintToPDF=600`, `OneNote=1200`), banded 600 DPI A4 printing (3 seamless bands), lossless PNG intermediates, Passport 1200 DPI / Aadhaar 800 DPI / PAN 794 DPI lossless PDFs & low-res warnings |
| `scripts/test-three-features.mjs` | **4 / 4 PASS** | Non-destructive single-image crop (preview, export, print PDF, SHA-256 unchanged), Apply-to-All PDFs + new upload inheritance + independent override, Smart Counter (`23p → 21sh`, custom ranges, unmerged duplex) |
| `scripts/test-passport.mjs` | **11 / 11 PASS** | Qty `2` on all 3 sizes, 20-copy exact layout, A4/4R pagination, pixel edits, PDF/JPG exports, strict PAN Photo (`≤ 18 KB`) & Sig (`≤ 9 KB`), spooler & SQLite |
| `scripts/test-aadhaar.mjs` | **10 / 10 PASS** | `AAAA0000` rules, A4/4R single & duplex mirroring, PDF/JPG exports, privacy temp cleanup, spooler & SQLite |
| `scripts/test-pan.mjs` | **4 / 4 PASS** (1 skipped) | A4/4R CR80 & original layouts, duplex mirroring, PDF & individual JPG exports, spooler & SQLite (`SAMPLE_PAN_PWD` live sample step skipped during automated run) |
| `scripts/run-tests.mjs` | **8 / 8 PASS** | 5 independent PDFs, page range validator, real Windows printers (`TASKalfa 3212i`, `Microsoft Print to PDF`, `OneNote`), 10-image single/duplex sequence, SQLite persistence |
| Silent Upgrade Install Check | Verified via `/S` | Exit code `0`, `CompanyName = SK Tech Services & Solutions`, `FileVersion = 1.0.0-beta.1`, `deleteAppDataOnUninstall: false` |

## 2. Manual Checks Still Required Before Wide Distribution
Because this environment is a single Windows PC without a deployed public HTTPS domain or EV code-signing certificate, complete these manual checks before sharing widely:
1. **Clean install on a second physical Windows 10/11 (64-bit) PC** (verify SmartScreen prompt, Desktop/Start Menu shortcuts, and first-launch Activation Screen).
2. **Deploy `licensing-server/` behind HTTPS** (Render / Railway / Fly.io / VPS + Caddy/Nginx), run `node setup-admin.mjs` with a strong password, verify real HTTPS activation & revocation from the desktop app, and set `PUBLIC_BASE_URL` before running `export-public-key.mjs` for future builds.
3. **Interactive Uninstall test** on a test PC (verify uninstaller removes program binaries cleanly while preserving `%APPDATA%\epoint-smart-print-portal\`).
4. **Live offline test during active printing** (disconnect Wi-Fi after activation and confirm local printing continues seamlessly inside the 30-day offline grace window).
5. **Optional:** Obtain a Windows code-signing certificate if you want to remove the Windows SmartScreen warning for website downloads.

## Status
**Ready for controlled Private Personal Beta testing** once `licensing-server` is deployed (or when issuing `offline_permanent` tokens bound to each tester's Device ID).
