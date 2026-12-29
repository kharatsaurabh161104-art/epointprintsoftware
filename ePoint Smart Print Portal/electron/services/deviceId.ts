import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, safeStorage } from 'electron';

let cachedDeviceId: string | null = null;

function formatDeviceIdFromDigest(hexDigest: string): string {
  const u = hexDigest.toUpperCase().slice(0, 16);
  return `EP-${u.slice(0, 4)}-${u.slice(4, 8)}-${u.slice(8, 12)}-${u.slice(12, 16)}`;
}

function readWindowsMachineGuid(): string {
  if (process.platform !== 'win32') return '';
  try {
    const out = execFileSync(
      'reg.exe',
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
      { encoding: 'utf8', windowsHide: true, timeout: 4000 }
    );
    const match = out.match(/MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]+)/);
    return match ? match[1].trim() : '';
  } catch {
    return '';
  }
}

function readOrCreateInstallSeed(): string {
  try {
    const seedPath = path.join(app.getPath('userData'), 'device-seed.dat');
    if (fs.existsSync(seedPath)) {
      const raw = fs.readFileSync(seedPath);
      if (safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(raw);
      }
      return raw.toString('utf8');
    }
    fs.mkdirSync(path.dirname(seedPath), { recursive: true });
    const seed = crypto.randomUUID();
    const data = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(seed)
      : Buffer.from(seed, 'utf8');
    fs.writeFileSync(seedPath, data, { mode: 0o600 });
    return seed;
  } catch {
    return `${os.hostname()}-${os.platform()}-${os.arch()}`;
  }
}

/**
 * Generates a stable, privacy-safe SHA-256 installation/device identifier:
 *   EP-XXXX-XXXX-XXXX-XXXX
 * Never exposes raw Windows MachineGuid, serial numbers, username, or personal documents.
 */
export function getDeviceId(): string {
  if (cachedDeviceId) return cachedDeviceId;

  const machineGuid = readWindowsMachineGuid();
  const cpuModel = os.cpus()?.[0]?.model || '';
  const cpuCount = os.cpus()?.length || 0;
  const totalMemGb = Math.round(os.totalmem() / (1024 * 1024 * 1024));
  const installSeed = machineGuid ? '' : readOrCreateInstallSeed();

  const material = [
    'epoint-smart-print-portal-device-v1',
    machineGuid,
    installSeed,
    process.platform,
    process.arch,
    cpuModel,
    String(cpuCount),
    String(totalMemGb),
  ].join('|');

  const digest = crypto.createHash('sha256').update(material).digest('hex');
  cachedDeviceId = formatDeviceIdFromDigest(digest);
  return cachedDeviceId;
}

export function getSafeDeviceLabel(): string {
  const host = (os.hostname() || 'Windows PC').replace(/[^\w\- ]+/g, '').slice(0, 48);
  return `${host} (${process.platform}/${process.arch})`;
}
