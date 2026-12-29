import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.join(process.cwd(), 'data');
fs.mkdirSync(dataDir, { recursive: true });

const privPath = path.join(dataDir, 'trial-ed25519-private.pem');
const pubPath = path.join(dataDir, 'trial-ed25519-public.pem');

if (fs.existsSync(privPath) && fs.existsSync(pubPath)) {
  console.log('Ed25519 keypair already exists in data/ — keeping existing keys.');
} else {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  fs.writeFileSync(privPath, privateKey, { mode: 0o600 });
  fs.writeFileSync(pubPath, publicKey, { mode: 0o644 });
  console.log('Generated new Ed25519 trial signing keypair in data/ (gitignored).');
}

const pubPem = fs.readFileSync(pubPath, 'utf8').trim();
const escapedPub = pubPem.replace(/\r?\n/g, '\\n');
console.log('\nEmbed ONLY the PUBLIC key below in desktop app electron/services/trialAuthConfig.ts:');
console.log(pubPem);
console.log('\nFor cloud env var TRIAL_SIGNING_PUBLIC_KEY_PEM:');
console.log(escapedPub);
