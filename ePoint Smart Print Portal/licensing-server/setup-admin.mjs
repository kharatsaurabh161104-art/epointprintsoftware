import crypto from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword, loadOrCreateEd25519KeyPair } from './crypto.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
fs.mkdirSync(dataDir, { recursive: true });

function prompt(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (ans) => {
      rl.close();
      resolve(ans);
    });
  });
}

async function main() {
  const keys = loadOrCreateEd25519KeyPair(dataDir);
  console.log(`Ed25519 keypair ready (source: ${keys.source}).`);
  console.log(`Public key file: ${path.join(dataDir, 'ed25519-public.pem')}`);
  console.log('KEEP data/ed25519-private.pem STRICTLY SECRET — NEVER copy it into the Electron app!');

  const username = (process.env.ADMIN_USERNAME || (await prompt('Admin username [admin]: ')) || 'admin').trim();
  const rawPwd = process.env.ADMIN_PASSWORD || (await prompt('Admin password (min 10 chars): '));
  if (!rawPwd || rawPwd.length < 10) {
    console.error('Error: Admin password must be at least 10 characters long.');
    process.exit(1);
  }

  const adminPath = path.join(dataDir, 'admin.json');
  const record = {
    username,
    passwordHash: hashPassword(rawPwd),
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(adminPath, JSON.stringify(record, null, 2), { mode: 0o600 });
  console.log(`Admin credentials hash saved to ${adminPath} (scrypt + random salt).`);
  console.log('Next step: run `node export-public-key.mjs` to embed ONLY the public key in the desktop app.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
