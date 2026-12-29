import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOrCreateEd25519KeyPair } from './crypto.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const targetFile = path.resolve(__dirname, '..', 'electron', 'services', 'licenseConfig.ts');
const defaultServerUrl = (process.env.PUBLIC_BASE_URL || '').trim();

const { publicKeyPem, source } = loadOrCreateEd25519KeyPair(dataDir);

const ts = `/**
 * PUBLIC verification configuration for ePoint Smart Print Portal licensing.
 *
 * SECURITY:
 * - ONLY the Ed25519 PUBLIC key belongs in this file.
 * - NEVER place the private signing key, admin password, or master keys here.
 * - Generated via licensing-server/export-public-key.mjs (safe to ship inside app.asar).
 */

export const LICENSE_PUBLIC_KEY_PEM = ${JSON.stringify(publicKeyPem)};

/**
 * Optional default HTTPS endpoint for your independent licensing server
 * (e.g. "https://license.yourdomain.com"). Users can also enter an HTTPS server URL
 * on the activation screen; tokens are ALWAYS verified against the embedded public key above.
 */
export const DEFAULT_LICENSE_SERVER_URL = ${JSON.stringify(defaultServerUrl)};

export const LICENSE_CHECK_INTERVAL_DAYS = 7;
export const LICENSE_GRACE_PERIOD_DAYS = 30;
`;

fs.writeFileSync(targetFile, ts, 'utf8');
console.log(`Synced Ed25519 PUBLIC key (source: ${source}) -> ${targetFile}`);
