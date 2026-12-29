import crypto from 'node:crypto';
import { TRIAL_CONFIG } from './config';
import { hashPassword, signTrialLease, verifyPassword } from './crypto';
import { dbQuery } from './db';
import { sanitizeDeviceName, sanitizeJobFields, sanitizeUsageMetadata } from './privacy';
import type {
  AdminAuditLogDoc,
  AdminDoc,
  ActivityLogDoc,
  PrintJobSummaryDoc,
  PrintModuleId,
  ShopDeviceDoc,
  ShopDoc,
  ShopStatus,
  SignedTrialLeasePayload,
  TrialSubscriptionDoc,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function makeShopCode(): string {
  return `EP-SHOP-${crypto.randomInt(100000, 999999)}`;
}

// ── Row mappers (snake_case PostgreSQL -> camelCase TS interfaces) ──
export function mapAdmin(r: Record<string, unknown>): AdminDoc {
  return {
    _id: String(r.id),
    username: String(r.username),
    email: String(r.email),
    name: String(r.name),
    passwordHash: String(r.password_hash),
    role: 'super_admin',
    createdAt: new Date(r.created_at as string),
    updatedAt: new Date(r.updated_at as string),
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at as string) : null,
  };
}

export function mapShop(r: Record<string, unknown>): ShopDoc {
  return {
    _id: String(r.id),
    shopCode: String(r.shop_code),
    shopName: String(r.shop_name),
    ownerName: String(r.owner_name),
    mobileNumber: String(r.mobile_number ?? ''),
    email: String(r.email ?? ''),
    address: String(r.address ?? ''),
    username: String(r.username),
    passwordHash: String(r.password_hash ?? ''),
    status: r.status as ShopStatus,
    trialDurationDays: Number(r.trial_duration_days ?? 15),
    maxDevices: Number(r.max_devices ?? 2),
    createdAt: new Date(r.created_at as string),
    updatedAt: new Date(r.updated_at as string),
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at as string) : null,
    lastOnlineAt: r.last_online_at ? new Date(r.last_online_at as string) : null,
    lastAppVersion: String(r.last_app_version ?? ''),
    notes: String(r.notes ?? ''),
    signupDeviceId: r.signup_device_id ? String(r.signup_device_id) : null,
    hasPriorDeviceTrial: Boolean(r.has_prior_device_trial),
  };
}

export function mapDevice(r: Record<string, unknown>): ShopDeviceDoc {
  return {
    _id: String(r.id),
    shopId: String(r.shop_id),
    deviceId: String(r.device_id),
    deviceName: String(r.device_name),
    platform: String(r.platform ?? 'win32'),
    appVersion: String(r.app_version ?? ''),
    status: r.status as ShopDeviceDoc['status'],
    registeredAt: new Date(r.registered_at as string),
    lastOnlineAt: new Date(r.last_online_at as string),
    deactivatedAt: r.deactivated_at ? new Date(r.deactivated_at as string) : null,
    releasedAt: r.released_at ? new Date(r.released_at as string) : null,
  };
}

export function mapTrial(r: Record<string, unknown>): TrialSubscriptionDoc {
  return {
    _id: String(r.id),
    shopId: String(r.shop_id),
    durationDays: Number(r.duration_days ?? 15),
    trialStartedAt: r.trial_started_at ? new Date(r.trial_started_at as string) : null,
    trialExpiresAt: r.trial_expires_at ? new Date(r.trial_expires_at as string) : null,
    status: r.status as TrialSubscriptionDoc['status'],
    extendedDaysTotal: Number(r.extended_days_total ?? 0),
    updatedAt: new Date(r.updated_at as string),
  };
}

export function mapJob(r: Record<string, unknown>): PrintJobSummaryDoc {
  return {
    _id: String(r.id),
    shopId: String(r.shop_id),
    shopCode: String(r.shop_code),
    shopName: String(r.shop_name),
    deviceId: String(r.device_id),
    jobShortId: String(r.job_short_id),
    module: r.module as PrintModuleId,
    fileFormat: String(r.file_format ?? ''),
    documentsCount: Number(r.documents_count ?? 1),
    pagesCount: Number(r.pages_count ?? 0),
    sheetsCount: Number(r.sheets_count ?? 0),
    copies: Number(r.copies ?? 1),
    printSides: (r.print_sides === 'duplex' ? 'duplex' : 'single'),
    paperSize: String(r.paper_size ?? 'A4'),
    printerModel: String(r.printer_model ?? ''),
    scanMode: String(r.scan_mode ?? ''),
    photoSize: String(r.photo_size ?? ''),
    photoQty: Number(r.photo_qty ?? 0),
    cardCategory: String(r.card_category ?? ''),
    cardsCount: Number(r.cards_count ?? 0),
    status: r.status as PrintJobSummaryDoc['status'],
    errorCode: String(r.error_code ?? ''),
    spoolerConfirmed: Boolean(r.spooler_confirmed),
    submittedAt: new Date(r.submitted_at as string),
    updatedAt: new Date(r.updated_at as string),
    completedAt: r.completed_at ? new Date(r.completed_at as string) : null,
  };
}

export function mapActivity(r: Record<string, unknown>): ActivityLogDoc {
  return {
    _id: String(r.id),
    shopId: String(r.shop_id),
    shopCode: String(r.shop_code),
    shopName: String(r.shop_name),
    deviceId: String(r.device_id),
    eventType: String(r.event_type),
    module: r.module as PrintModuleId,
    status: String(r.status),
    message: String(r.message),
    timestamp: new Date(r.timestamp as string),
    metadata: (r.metadata as Record<string, string | number | boolean | null>) ?? {},
  };
}

export function mapAudit(r: Record<string, unknown>): AdminAuditLogDoc {
  return {
    _id: String(r.id),
    adminId: String(r.admin_id),
    adminUsername: String(r.admin_username),
    action: r.action as AdminAuditLogDoc['action'],
    targetShopId: r.target_shop_id ? String(r.target_shop_id) : null,
    targetShopCode: r.target_shop_code ? String(r.target_shop_code) : null,
    details: String(r.details),
    createdAt: new Date(r.created_at as string),
  };
}

export function computeRemainingDays(trialExpiresAt: Date | null, now = new Date()): number | null {
  if (!trialExpiresAt) return null;
  const diff = trialExpiresAt.getTime() - now.getTime();
  if (diff <= 0) return 0;
  return Math.ceil(diff / DAY_MS);
}

export function effectiveShopStatus(
  shop: Pick<ShopDoc, 'status'>,
  trial: Pick<TrialSubscriptionDoc, 'trialExpiresAt'> | null,
  now = new Date()
): ShopStatus {
  if (shop.status === 'pending_approval') return 'pending_approval';
  if (shop.status === 'rejected') return 'rejected';
  if (shop.status === 'revoked') return 'revoked';
  if (shop.status === 'blocked') return 'blocked';
  if (trial?.trialExpiresAt && trial.trialExpiresAt.getTime() <= now.getTime()) {
    return 'expired';
  }
  return 'active';
}

export function issueSignedLeaseFor(
  shop: ShopDoc,
  trial: TrialSubscriptionDoc,
  deviceId: string,
  now = new Date()
): { token: string; payload: SignedTrialLeasePayload } {
  const startedAt = trial.trialStartedAt ?? now;
  const expiresAt = trial.trialExpiresAt ?? new Date(startedAt.getTime() + trial.durationDays * DAY_MS);
  const nextCheckAt = new Date(now.getTime() + TRIAL_CONFIG.onlineCheckIntervalHours * HOUR_MS);
  const graceExpiresAt = new Date(now.getTime() + TRIAL_CONFIG.offlineGracePeriodHours * HOUR_MS);
  const status = effectiveShopStatus(shop, trial, now);

  const payload: SignedTrialLeasePayload = {
    v: 1,
    jti: crypto.randomUUID(),
    shopId: shop._id,
    shopCode: shop.shopCode,
    shopName: shop.shopName,
    username: shop.username,
    deviceId,
    status,
    trialDurationDays: trial.durationDays,
    trialStartedAt: startedAt.toISOString(),
    trialExpiresAt: expiresAt.toISOString(),
    serverTimeUtc: now.toISOString(),
    checkIntervalHours: TRIAL_CONFIG.onlineCheckIntervalHours,
    gracePeriodHours: TRIAL_CONFIG.offlineGracePeriodHours,
    nextCheckAt: nextCheckAt.toISOString(),
    graceExpiresAt: graceExpiresAt.toISOString(),
  };

  return { token: signTrialLease(payload), payload };
}

export async function recordAdminAudit(entry: {
  adminId: string;
  adminUsername: string;
  action: AdminAuditLogDoc['action'];
  targetShopId?: string | null;
  targetShopCode?: string | null;
  details: string;
}): Promise<void> {
  await dbQuery(
    `INSERT INTO admin_audit_logs (id, admin_id, admin_username, action, target_shop_id, target_shop_code, details, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      crypto.randomUUID(),
      entry.adminId,
      entry.adminUsername,
      entry.action,
      entry.targetShopId ?? null,
      entry.targetShopCode ?? null,
      entry.details,
      new Date(),
    ]
  );
}

export async function recordActivity(entry: {
  shopId: string;
  shopCode: string;
  shopName: string;
  deviceId: string;
  eventType: string;
  module: PrintModuleId;
  status: string;
  message: string;
  metadata?: Record<string, string | number | boolean | null>;
  timestamp?: Date;
}): Promise<void> {
  await dbQuery(
    `INSERT INTO activity_logs (id, shop_id, shop_code, shop_name, device_id, event_type, module, status, message, timestamp, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
    [
      crypto.randomUUID(),
      entry.shopId,
      entry.shopCode,
      entry.shopName,
      entry.deviceId,
      entry.eventType,
      entry.module,
      entry.status,
      entry.message,
      entry.timestamp ?? new Date(),
      JSON.stringify(entry.metadata ?? {}),
    ]
  );
}

export async function desktopRegister(params: {
  fullName: string;
  email: string;
  password: string;
  deviceId: string;
  deviceName?: string;
  platform?: string;
  appVersion?: string;
}) {
  const fullName = params.fullName.trim();
  const email = params.email.trim().toLowerCase();
  const deviceId = params.deviceId.trim().toUpperCase();
  const deviceName = sanitizeDeviceName(params.deviceName);
  const appVersion = (params.appVersion || '1.0.0-beta.1').slice(0, 32);
  const now = new Date();

  const existing = await dbQuery(
    `SELECT id FROM shops WHERE email = $1 OR username = $1 LIMIT 1`,
    [email]
  );
  if (existing.rows.length > 0) {
    return {
      ok: false as const,
      status: 409,
      code: 'EMAIL_EXISTS',
      error: 'An account with this email address already exists. Please log in instead.',
    };
  }

  // Flag if this exact computer already started a previous trial
  const prior = await dbQuery(
    `SELECT 1 FROM shop_devices sd
     JOIN trial_subscriptions ts ON ts.shop_id = sd.shop_id
     WHERE sd.device_id = $1 AND ts.trial_started_at IS NOT NULL
     LIMIT 1`,
    [deviceId]
  );
  const hasPriorDeviceTrial = prior.rows.length > 0;

  const shopId = crypto.randomUUID();
  const shopCode = makeShopCode();
  const notes = hasPriorDeviceTrial
    ? 'Notice: Registration submitted from a computer already linked to a previous trial. Review before approving.'
    : '';

  await dbQuery(
    `INSERT INTO shops (id, shop_code, shop_name, owner_name, mobile_number, email, address, username, password_hash, status, trial_duration_days, max_devices, created_at, updated_at, last_online_at, last_app_version, notes, signup_device_id, has_prior_device_trial)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending_approval',$10,$11,$12,$12,$12,$13,$14,$15,$16)`,
    [
      shopId,
      shopCode,
      fullName,
      fullName,
      'Pending',
      email,
      'Submitted via Desktop Sign Up',
      email,
      hashPassword(params.password),
      TRIAL_CONFIG.defaultTrialDays,
      TRIAL_CONFIG.maxDevicesPerShop,
      now,
      appVersion,
      notes,
      deviceId,
      hasPriorDeviceTrial,
    ]
  );

  await dbQuery(
    `INSERT INTO trial_subscriptions (id, shop_id, duration_days, trial_started_at, trial_expires_at, status, extended_days_total, updated_at)
     VALUES ($1,$2,$3,NULL,NULL,'pending_approval',0,$4)`,
    [crypto.randomUUID(), shopId, TRIAL_CONFIG.defaultTrialDays, now]
  );

  await recordActivity({
    shopId,
    shopCode,
    shopName: fullName,
    deviceId,
    eventType: 'signup_requested',
    module: 'general',
    status: 'pending_approval',
    message: hasPriorDeviceTrial
      ? `New signup request from ${deviceName} (flagged: computer has prior trial history).`
      : `New signup request submitted from ${deviceName}. Awaiting admin approval.`,
    metadata: { appVersion, hasPriorDeviceTrial },
  });

  return {
    ok: true as const,
    status: 'pending_approval' as const,
    shopCode,
    message: 'Registration successful. Please wait for admin approval.',
  };
}

export async function desktopLogin(params: {
  username?: string;
  email?: string;
  password: string;
  deviceId: string;
  deviceName?: string;
  platform?: string;
  appVersion?: string;
}) {
  const identifier = (params.email || params.username || '').trim().toLowerCase();
  const deviceId = params.deviceId.trim().toUpperCase();
  const deviceName = sanitizeDeviceName(params.deviceName);
  const appVersion = (params.appVersion || '1.0.0-beta.1').slice(0, 32);
  const now = new Date();

  const shopRes = await dbQuery(`SELECT * FROM shops WHERE email = $1 OR username = $1 LIMIT 1`, [identifier]);
  const shop = shopRes.rows[0] ? mapShop(shopRes.rows[0]) : null;
  if (!shop || !verifyPassword(params.password, shop.passwordHash)) {
    if (shop) {
      await recordActivity({
        shopId: shop._id,
        shopCode: shop.shopCode,
        shopName: shop.shopName,
        deviceId,
        eventType: 'login_failed',
        module: 'general',
        status: 'failed',
        message: 'Invalid password entered on desktop app.',
      });
    }
    return { ok: false as const, status: 401, code: 'INVALID_CREDENTIALS', error: 'Invalid email address or password.' };
  }

  let trialRes = await dbQuery(`SELECT * FROM trial_subscriptions WHERE shop_id = $1 LIMIT 1`, [shop._id]);
  let trial: TrialSubscriptionDoc;
  if (trialRes.rows.length === 0) {
    const newTrialId = crypto.randomUUID();
    const initialStatus = shop.status === 'pending_approval' ? 'pending_approval' : 'pending_first_login';
    await dbQuery(
      `INSERT INTO trial_subscriptions (id, shop_id, duration_days, trial_started_at, trial_expires_at, status, extended_days_total, updated_at)
       VALUES ($1,$2,$3,NULL,NULL,$4,0,$5)`,
      [newTrialId, shop._id, shop.trialDurationDays || TRIAL_CONFIG.defaultTrialDays, initialStatus, now]
    );
    trial = {
      _id: newTrialId,
      shopId: shop._id,
      durationDays: shop.trialDurationDays || TRIAL_CONFIG.defaultTrialDays,
      trialStartedAt: null,
      trialExpiresAt: null,
      status: initialStatus,
      extendedDaysTotal: 0,
      updatedAt: now,
    };
  } else {
    trial = mapTrial(trialRes.rows[0]);
  }

  if (shop.status === 'pending_approval') {
    await recordActivity({
      shopId: shop._id,
      shopCode: shop.shopCode,
      shopName: shop.shopName,
      deviceId,
      eventType: 'auth_blocked',
      module: 'general',
      status: 'pending_approval',
      message: 'Login denied: account awaiting admin approval.',
    });
    return {
      ok: false as const,
      status: 403,
      code: 'PENDING_APPROVAL',
      error: 'Your account is pending admin approval. Please wait for the ePoint administrator to approve your registration.',
    };
  }

  if (shop.status === 'rejected') {
    await recordActivity({
      shopId: shop._id,
      shopCode: shop.shopCode,
      shopName: shop.shopName,
      deviceId,
      eventType: 'auth_blocked',
      module: 'general',
      status: 'rejected',
      message: 'Login denied: registration rejected by administrator.',
    });
    return {
      ok: false as const,
      status: 403,
      code: 'ACCOUNT_REJECTED',
      error: 'Your registration request was rejected by the ePoint administrator.',
    };
  }

  if (shop.status === 'revoked') {
    await recordActivity({
      shopId: shop._id,
      shopCode: shop.shopCode,
      shopName: shop.shopName,
      deviceId,
      eventType: 'auth_blocked',
      module: 'general',
      status: 'revoked',
      message: 'Login denied: shop access permanently revoked.',
    });
    return {
      ok: false as const,
      status: 403,
      code: 'SHOP_REVOKED',
      error: 'Your shop access has been permanently revoked by the ePoint administrator.',
    };
  }

  if (shop.status === 'blocked') {
    await recordActivity({
      shopId: shop._id,
      shopCode: shop.shopCode,
      shopName: shop.shopName,
      deviceId,
      eventType: 'auth_blocked',
      module: 'general',
      status: 'blocked',
      message: 'Login denied: shop temporarily blocked.',
    });
    return {
      ok: false as const,
      status: 403,
      code: 'SHOP_BLOCKED',
      error: 'Your shop account is temporarily blocked. Please contact the ePoint administrator.',
    };
  }

  if (trial.trialExpiresAt && trial.trialExpiresAt.getTime() <= now.getTime()) {
    await dbQuery(`UPDATE shops SET status='expired', updated_at=$2 WHERE id=$1`, [shop._id, now]);
    await dbQuery(`UPDATE trial_subscriptions SET status='expired', updated_at=$2 WHERE id=$1`, [trial._id, now]);
    await recordActivity({
      shopId: shop._id,
      shopCode: shop.shopCode,
      shopName: shop.shopName,
      deviceId,
      eventType: 'auth_blocked',
      module: 'general',
      status: 'expired',
      message: 'Login denied: 15-day testing period expired.',
    });
    return {
      ok: false as const,
      status: 403,
      code: 'TRIAL_EXPIRED',
      error: 'Your 15-day testing period has expired. Please contact ePoint administrator.',
    };
  }

  // Device Binding (Max 2 active PCs per shop)
  const devRes = await dbQuery(`SELECT * FROM shop_devices WHERE shop_id=$1 AND device_id=$2 LIMIT 1`, [shop._id, deviceId]);
  const existingDevice = devRes.rows[0] ? mapDevice(devRes.rows[0]) : null;
  const maxDevices = shop.maxDevices || TRIAL_CONFIG.maxDevicesPerShop;
  let deviceRegisteredNow = false;

  if (existingDevice) {
    if (existingDevice.status === 'deactivated') {
      await recordActivity({
        shopId: shop._id,
        shopCode: shop.shopCode,
        shopName: shop.shopName,
        deviceId,
        eventType: 'auth_blocked',
        module: 'general',
        status: 'device_deactivated',
        message: 'Login denied: device deactivated by administrator.',
      });
      return {
        ok: false as const,
        status: 403,
        code: 'DEVICE_DEACTIVATED',
        error: 'This computer has been deactivated by the ePoint administrator.',
      };
    }

    if (existingDevice.status === 'released') {
      const cntRes = await dbQuery(`SELECT COUNT(*)::int AS cnt FROM shop_devices WHERE shop_id=$1 AND status='active'`, [shop._id]);
      const activeCount = Number(cntRes.rows[0].cnt);
      if (activeCount >= maxDevices) {
        await recordActivity({
          shopId: shop._id,
          shopCode: shop.shopCode,
          shopName: shop.shopName,
          deviceId,
          eventType: 'device_rejected',
          module: 'general',
          status: 'rejected',
          message: `Login denied: device limit (${maxDevices}) reached.`,
        });
        return {
          ok: false as const,
          status: 403,
          code: 'DEVICE_LIMIT_REACHED',
          error: `Device limit reached (${activeCount}/${maxDevices} computers active). Ask the administrator to release an old device slot first.`,
        };
      }
      await dbQuery(
        `UPDATE shop_devices SET status='active', device_name=$2, app_version=$3, last_online_at=$4, released_at=NULL, deactivated_at=NULL WHERE id=$1`,
        [existingDevice._id, deviceName, appVersion, now]
      );
      deviceRegisteredNow = true;
    } else {
      await dbQuery(
        `UPDATE shop_devices SET device_name=$2, app_version=$3, last_online_at=$4 WHERE id=$1`,
        [existingDevice._id, deviceName, appVersion, now]
      );
    }
  } else {
    const cntRes = await dbQuery(`SELECT COUNT(*)::int AS cnt FROM shop_devices WHERE shop_id=$1 AND status='active'`, [shop._id]);
    const activeCount = Number(cntRes.rows[0].cnt);
    if (activeCount >= maxDevices) {
      await recordActivity({
        shopId: shop._id,
        shopCode: shop.shopCode,
        shopName: shop.shopName,
        deviceId,
        eventType: 'device_rejected',
        module: 'general',
        status: 'rejected',
        message: `3rd+ device login rejected (${activeCount}/${maxDevices} active).`,
      });
      return {
        ok: false as const,
        status: 403,
        code: 'DEVICE_LIMIT_REACHED',
        error: `Maximum ${maxDevices} authorized computers reached for this shop. Ask the ePoint administrator to release an old device slot before logging in on this computer.`,
      };
    }

    await dbQuery(
      `INSERT INTO shop_devices (id, shop_id, device_id, device_name, platform, app_version, status, registered_at, last_online_at)
       VALUES ($1,$2,$3,$4,$5,$6,'active',$7,$7)`,
      [crypto.randomUUID(), shop._id, deviceId, deviceName, (params.platform || 'win32').slice(0, 24), appVersion, now]
    );
    deviceRegisteredNow = true;
  }

  // Start trial strictly on FIRST successful login after approval
  if (!trial.trialStartedAt || !trial.trialExpiresAt) {
    const expiresAt = new Date(now.getTime() + trial.durationDays * DAY_MS);
    trial = { ...trial, trialStartedAt: now, trialExpiresAt: expiresAt, status: 'active', updatedAt: now };
    await dbQuery(
      `UPDATE trial_subscriptions SET trial_started_at=$2, trial_expires_at=$3, status='active', updated_at=$2 WHERE id=$1`,
      [trial._id, now, expiresAt]
    );
  }

  await dbQuery(
    `UPDATE shops SET last_login_at=$2, last_online_at=$2, last_app_version=$3, updated_at=$2 WHERE id=$1`,
    [shop._id, now, appVersion]
  );

  if (deviceRegisteredNow) {
    await recordActivity({
      shopId: shop._id,
      shopCode: shop.shopCode,
      shopName: shop.shopName,
      deviceId,
      eventType: 'device_registered',
      module: 'general',
      status: 'ok',
      message: `Authorized device "${deviceName}" registered.`,
      metadata: { appVersion },
    });
  }

  await recordActivity({
    shopId: shop._id,
    shopCode: shop.shopCode,
    shopName: shop.shopName,
    deviceId,
    eventType: 'login',
    module: 'general',
    status: 'ok',
    message: `Shop logged in from ${deviceName}.`,
    metadata: { appVersion },
  });

  const { token, payload } = issueSignedLeaseFor(shop, trial, deviceId, now);
  return { ok: true as const, token, lease: payload, remainingDays: computeRemainingDays(trial.trialExpiresAt, now) };
}

export async function desktopVerifyLease(payload: SignedTrialLeasePayload, appVersion?: string) {
  const now = new Date();
  const shopRes = await dbQuery(`SELECT * FROM shops WHERE id=$1 LIMIT 1`, [payload.shopId]);
  const shop = shopRes.rows[0] ? mapShop(shopRes.rows[0]) : null;
  if (!shop) {
    return { ok: false as const, code: 'SHOP_DELETED', status: 403, error: 'Shop account no longer exists.' };
  }
  if (shop.status === 'pending_approval') {
    return { ok: false as const, code: 'PENDING_APPROVAL', status: 403, error: 'Your account is pending admin approval. Please wait for the ePoint administrator.' };
  }
  if (shop.status === 'rejected') {
    return { ok: false as const, code: 'ACCOUNT_REJECTED', status: 403, error: 'Your registration request was rejected by the ePoint administrator.' };
  }
  if (shop.status === 'revoked') {
    return { ok: false as const, code: 'SHOP_REVOKED', status: 403, error: 'Your shop access has been permanently revoked by the ePoint administrator.' };
  }
  if (shop.status === 'blocked') {
    return { ok: false as const, code: 'SHOP_BLOCKED', status: 403, error: 'Your shop account is temporarily blocked. Contact the ePoint administrator.' };
  }

  const trialRes = await dbQuery(`SELECT * FROM trial_subscriptions WHERE shop_id=$1 LIMIT 1`, [shop._id]);
  const trial = trialRes.rows[0] ? mapTrial(trialRes.rows[0]) : null;
  if (!trial) {
    return { ok: false as const, code: 'NO_SUBSCRIPTION', status: 403, error: 'Trial subscription record missing.' };
  }
  if (trial.trialExpiresAt && trial.trialExpiresAt.getTime() <= now.getTime()) {
    await dbQuery(`UPDATE shops SET status='expired', updated_at=$2 WHERE id=$1`, [shop._id, now]);
    await dbQuery(`UPDATE trial_subscriptions SET status='expired', updated_at=$2 WHERE id=$1`, [trial._id, now]);
    return { ok: false as const, code: 'TRIAL_EXPIRED', status: 403, error: 'Your 15-day testing period has expired. Please contact ePoint administrator.' };
  }

  const devRes = await dbQuery(`SELECT * FROM shop_devices WHERE shop_id=$1 AND device_id=$2 LIMIT 1`, [shop._id, payload.deviceId]);
  const dev = devRes.rows[0] ? mapDevice(devRes.rows[0]) : null;
  if (!dev || dev.status !== 'active') {
    return {
      ok: false as const,
      code: dev?.status === 'deactivated' ? 'DEVICE_DEACTIVATED' : 'DEVICE_RELEASED',
      status: 403,
      error: 'This computer is no longer authorized for this shop. Please log in again or contact the administrator.',
    };
  }

  const safeVer = (appVersion || dev.appVersion || '').slice(0, 32);
  await dbQuery(`UPDATE shop_devices SET last_online_at=$2, app_version=COALESCE(NULLIF($3,''), app_version) WHERE id=$1`, [dev._id, now, safeVer]);
  await dbQuery(`UPDATE shops SET last_online_at=$2, last_app_version=COALESCE(NULLIF($3,''), last_app_version), updated_at=$2 WHERE id=$1`, [shop._id, now, safeVer]);

  const issued = issueSignedLeaseFor(shop, trial, payload.deviceId, now);
  return { ok: true as const, token: issued.token, lease: issued.payload, remainingDays: computeRemainingDays(trial.trialExpiresAt, now) };
}

export async function ingestDesktopEvents(
  payload: SignedTrialLeasePayload,
  batch: {
    events: Array<{ eventType: string; module: PrintModuleId; timestamp?: string; status: string; metadata?: Record<string, unknown> }>;
    jobs: Array<Record<string, unknown>>;
    appVersion?: string;
  }
) {
  const now = new Date();
  const shopRes = await dbQuery(`SELECT * FROM shops WHERE id=$1 LIMIT 1`, [payload.shopId]);
  const shop = shopRes.rows[0] ? mapShop(shopRes.rows[0]) : null;
  if (!shop) return { ok: false as const, status: 403, code: 'SHOP_DELETED', error: 'Shop not found.' };

  const trialRes = await dbQuery(`SELECT * FROM trial_subscriptions WHERE shop_id=$1 LIMIT 1`, [shop._id]);
  const trial = trialRes.rows[0] ? mapTrial(trialRes.rows[0]) : null;
  const effStatus = effectiveShopStatus(shop, trial, now);

  const safeVer = (batch.appVersion || '').slice(0, 32);
  await dbQuery(`UPDATE shop_devices SET last_online_at=$3, app_version=COALESCE(NULLIF($4,''), app_version) WHERE shop_id=$1 AND device_id=$2`, [shop._id, payload.deviceId, now, safeVer]);
  await dbQuery(`UPDATE shops SET last_online_at=$2, last_app_version=COALESCE(NULLIF($3,''), last_app_version) WHERE id=$1`, [shop._id, now, safeVer]);

  let insertedEvents = 0;
  for (const ev of batch.events) {
    const meta = sanitizeUsageMetadata(ev.metadata as never);
    const ts = ev.timestamp ? new Date(ev.timestamp) : now;
    const status = ev.status.slice(0, 24);
    await dbQuery(
      `INSERT INTO usage_events (id, shop_id, shop_code, shop_name, device_id, event_type, module, timestamp, server_received_at, status, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
      [crypto.randomUUID(), shop._id, shop.shopCode, shop.shopName, payload.deviceId, ev.eventType, ev.module, ts, now, status, JSON.stringify(meta)]
    );
    await recordActivity({
      shopId: shop._id,
      shopCode: shop.shopCode,
      shopName: shop.shopName,
      deviceId: payload.deviceId,
      eventType: ev.eventType,
      module: ev.module,
      status,
      message: `${ev.eventType.replace(/_/g, ' ')} (${ev.module})`,
      timestamp: ts,
      metadata: {
        ...(meta.fileFormat ? { format: meta.fileFormat } : {}),
        ...(meta.pagesCount !== undefined ? { pages: meta.pagesCount } : {}),
        ...(meta.sheetsCount !== undefined ? { sheets: meta.sheetsCount } : {}),
        ...(meta.errorCode ? { errorCode: meta.errorCode } : {}),
      },
    });
    insertedEvents++;
  }

  let upsertedJobs = 0;
  for (const rawJob of batch.jobs) {
    const j = sanitizeJobFields(rawJob as never);
    await dbQuery(
      `INSERT INTO print_job_summaries (
        id, shop_id, shop_code, shop_name, device_id, job_short_id, module, file_format,
        documents_count, pages_count, sheets_count, copies, print_sides, paper_size, printer_model,
        scan_mode, photo_size, photo_qty, card_category, cards_count, status, error_code,
        spooler_confirmed, submitted_at, updated_at, completed_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
      ON CONFLICT (shop_id, job_short_id) DO UPDATE SET
        shop_code=EXCLUDED.shop_code, shop_name=EXCLUDED.shop_name, device_id=EXCLUDED.device_id,
        module=EXCLUDED.module, file_format=EXCLUDED.file_format, documents_count=EXCLUDED.documents_count,
        pages_count=EXCLUDED.pages_count, sheets_count=EXCLUDED.sheets_count, copies=EXCLUDED.copies,
        print_sides=EXCLUDED.print_sides, paper_size=EXCLUDED.paper_size, printer_model=EXCLUDED.printer_model,
        scan_mode=EXCLUDED.scan_mode, photo_size=EXCLUDED.photo_size, photo_qty=EXCLUDED.photo_qty,
        card_category=EXCLUDED.card_category, cards_count=EXCLUDED.cards_count, status=EXCLUDED.status,
        error_code=EXCLUDED.error_code, spooler_confirmed=EXCLUDED.spooler_confirmed,
        updated_at=EXCLUDED.updated_at, completed_at=EXCLUDED.completed_at`,
      [
        crypto.randomUUID(), shop._id, shop.shopCode, shop.shopName, payload.deviceId, j.jobShortId,
        j.module, j.fileFormat, j.documentsCount, j.pagesCount, j.sheetsCount, j.copies,
        j.printSides, j.paperSize, j.printerModel, j.scanMode, j.photoSize, j.photoQty,
        j.cardCategory, j.cardsCount, j.status, j.errorCode, j.spoolerConfirmed,
        j.submittedAt, now, j.completedAt,
      ]
    );
    upsertedJobs++;
  }

  return { ok: true as const, insertedEvents, upsertedJobs, shopStatus: effStatus, serverTimeUtc: now.toISOString() };
}

export async function createShopRecord(params: {
  shopName: string;
  ownerName: string;
  mobileNumber: string;
  email?: string;
  address: string;
  username: string;
  password: string;
  trialDurationDays?: number;
  notes?: string;
  admin: { adminId: string; username: string };
}) {
  const now = new Date();
  const shopId = crypto.randomUUID();
  const shopCode = makeShopCode();
  const username = params.username.trim().toLowerCase();
  const email = (params.email || '').trim().toLowerCase();
  const trialDays = Math.max(1, Math.min(365, Math.round(params.trialDurationDays || TRIAL_CONFIG.defaultTrialDays)));

  const shopInsert = await dbQuery(
    `INSERT INTO shops (id, shop_code, shop_name, owner_name, mobile_number, email, address, username, password_hash, status, trial_duration_days, max_devices, created_at, updated_at, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active',$10,$11,$12,$12,$13)
     RETURNING *`,
    [
      shopId, shopCode, params.shopName.trim(), params.ownerName.trim(), params.mobileNumber.trim(),
      email, params.address.trim(), username, hashPassword(params.password), trialDays,
      TRIAL_CONFIG.maxDevicesPerShop, now, (params.notes || '').trim(),
    ]
  );

  const trialInsert = await dbQuery(
    `INSERT INTO trial_subscriptions (id, shop_id, duration_days, trial_started_at, trial_expires_at, status, extended_days_total, updated_at)
     VALUES ($1,$2,$3,NULL,NULL,'pending_first_login',0,$4)
     RETURNING *`,
    [crypto.randomUUID(), shopId, trialDays, now]
  );

  await recordAdminAudit({
    adminId: params.admin.adminId,
    adminUsername: params.admin.username,
    action: 'shop_created',
    targetShopId: shopId,
    targetShopCode: shopCode,
    details: `Registered shop "${params.shopName.trim()}" (@${username}) with ${trialDays}-day trial (starts on first desktop login).`,
  });

  const safeShop = mapShop(shopInsert.rows[0]);
  const { passwordHash: _omit, ...rest } = safeShop;
  return { shop: rest, trial: mapTrial(trialInsert.rows[0]) };
}

export function dateRangeFromFilter(
  range: string | null,
  fromParam: string | null,
  toParam: string | null
): { start: Date | null; end: Date | null } {
  const now = new Date();
  if (range === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { start, end: now };
  }
  if (range === '7d') return { start: new Date(now.getTime() - 7 * DAY_MS), end: now };
  if (range === '15d') return { start: new Date(now.getTime() - 15 * DAY_MS), end: now };
  if (range === 'custom' && (fromParam || toParam)) {
    const start = fromParam ? new Date(`${fromParam}T00:00:00.000Z`) : null;
    const end = toParam ? new Date(`${toParam}T23:59:59.999Z`) : null;
    return {
      start: start && !Number.isNaN(start.getTime()) ? start : null,
      end: end && !Number.isNaN(end.getTime()) ? end : null,
    };
  }
  return { start: null, end: null };
}

export async function getDashboardData(filters: {
  range?: string | null;
  from?: string | null;
  to?: string | null;
  shopId?: string | null;
  module?: string | null;
}) {
  const now = new Date();
  const [shopsRes, trialsRes, devRes] = await Promise.all([
    dbQuery(`SELECT id, shop_code, shop_name, status FROM shops`),
    dbQuery(`SELECT shop_id, trial_expires_at FROM trial_subscriptions`),
    dbQuery(`SELECT COUNT(*)::int AS cnt FROM shop_devices WHERE status='active'`),
  ]);

  const trialMap = new Map(trialsRes.rows.map((r) => [String(r.shop_id), { trialExpiresAt: r.trial_expires_at ? new Date(r.trial_expires_at as string) : null }]));
  let activeTrialShops = 0;
  let pendingApprovalShops = 0;
  let expiredShops = 0;
  let blockedShops = 0;
  for (const r of shopsRes.rows) {
    const st = effectiveShopStatus({ status: r.status as ShopStatus }, trialMap.get(String(r.id)) ?? null, now);
    if (st === 'active') activeTrialShops++;
    else if (st === 'pending_approval') pendingApprovalShops++;
    else if (st === 'expired') expiredShops++;
    else blockedShops++;
  }

  const where: string[] = [];
  const params: unknown[] = [];
  const { start, end } = dateRangeFromFilter(filters.range ?? null, filters.from ?? null, filters.to ?? null);
  if (start) { params.push(start); where.push(`submitted_at >= $${params.length}`); }
  if (end) { params.push(end); where.push(`submitted_at <= $${params.length}`); }
  if (filters.shopId && filters.shopId !== 'all') { params.push(filters.shopId); where.push(`shop_id = $${params.length}`); }
  if (filters.module && filters.module !== 'all') { params.push(filters.module); where.push(`module = $${params.length}`); }

  const jobsRes = await dbQuery(
    `SELECT * FROM print_job_summaries ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`,
    params
  );
  const jobs = jobsRes.rows.map(mapJob);

  let totalPages = 0;
  let totalSheets = 0;
  const dailyMap = new Map<string, { date: string; jobs: number; pages: number; sheets: number }>();
  const shopUsageMap = new Map<string, { shopId: string; shopName: string; jobs: number; pages: number; sheets: number }>();
  const moduleMap = new Map<string, { module: string; jobs: number; pages: number; sheets: number }>();
  const formatMap = new Map<string, { format: string; count: number }>();
  let successJobs = 0;
  let submittedJobs = 0;
  let failedJobs = 0;
  let cancelledJobs = 0;

  for (const j of jobs) {
    totalPages += j.pagesCount || 0;
    totalSheets += j.sheetsCount || 0;

    const dayKey = new Date(j.submittedAt).toISOString().slice(0, 10);
    const dCur = dailyMap.get(dayKey) || { date: dayKey, jobs: 0, pages: 0, sheets: 0 };
    dCur.jobs += 1; dCur.pages += j.pagesCount || 0; dCur.sheets += j.sheetsCount || 0;
    dailyMap.set(dayKey, dCur);

    const sCur = shopUsageMap.get(j.shopId) || { shopId: j.shopId, shopName: j.shopName, jobs: 0, pages: 0, sheets: 0 };
    sCur.jobs += 1; sCur.pages += j.pagesCount || 0; sCur.sheets += j.sheetsCount || 0;
    shopUsageMap.set(j.shopId, sCur);

    const mCur = moduleMap.get(j.module) || { module: j.module, jobs: 0, pages: 0, sheets: 0 };
    mCur.jobs += 1; mCur.pages += j.pagesCount || 0; mCur.sheets += j.sheetsCount || 0;
    moduleMap.set(j.module, mCur);

    const fmt = (j.fileFormat || j.module).toUpperCase();
    const fCur = formatMap.get(fmt) || { format: fmt, count: 0 };
    fCur.count += 1;
    formatMap.set(fmt, fCur);

    if (j.status === 'completed') successJobs++;
    else if (j.status === 'submitted' || j.status === 'waiting' || j.status === 'processing') submittedJobs++;
    else if (j.status === 'failed') failedJobs++;
    else if (j.status === 'cancelled') cancelledJobs++;
  }

  return {
    summary: {
      totalShops: shopsRes.rows.length,
      activeTrialShops,
      pendingApprovalShops,
      expiredShops,
      blockedShops,
      authorizedDevices: Number(devRes.rows[0]?.cnt ?? 0),
      totalJobs: jobs.length,
      totalPages,
      totalSheets,
    },
    charts: {
      daily: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      shopWise: Array.from(shopUsageMap.values()).sort((a, b) => b.sheets - a.sheets).slice(0, 12),
      moduleWise: Array.from(moduleMap.values()).sort((a, b) => b.jobs - a.jobs),
      formatDist: Array.from(formatMap.values()).sort((a, b) => b.count - a.count),
      statusDist: [
        { name: 'Completed (Spooler)', value: successJobs },
        { name: 'Submitted / Active', value: submittedJobs },
        { name: 'Failed', value: failedJobs },
        { name: 'Cancelled', value: cancelledJobs },
      ],
    },
    shops: shopsRes.rows.map((s) => ({ _id: String(s.id), shopName: String(s.shop_name), shopCode: String(s.shop_code) })),
  };
}

export async function getShopReport(shopId: string) {
  const now = new Date();
  const shopRes = await dbQuery(`SELECT * FROM shops WHERE id=$1 LIMIT 1`, [shopId]);
  if (shopRes.rows.length === 0) return null;
  const shop = mapShop(shopRes.rows[0]);
  const { passwordHash: _omit, ...safeShop } = shop;

  const [trialRes, devRes, jobsRes] = await Promise.all([
    dbQuery(`SELECT * FROM trial_subscriptions WHERE shop_id=$1 LIMIT 1`, [shopId]),
    dbQuery(`SELECT * FROM shop_devices WHERE shop_id=$1 ORDER BY registered_at DESC`, [shopId]),
    dbQuery(`SELECT * FROM print_job_summaries WHERE shop_id=$1 ORDER BY submitted_at DESC`, [shopId]),
  ]);

  const trial = trialRes.rows[0] ? mapTrial(trialRes.rows[0]) : null;
  const devices = devRes.rows.map(mapDevice);
  const jobs = jobsRes.rows.map(mapJob);

  let totalPages = 0;
  let totalSheets = 0;
  const moduleStats: Record<string, { jobs: number; pages: number; sheets: number; cards: number; failed: number }> = {};
  const dailyMap = new Map<string, { date: string; jobs: number; pages: number; sheets: number }>();

  for (const j of jobs) {
    totalPages += j.pagesCount || 0;
    totalSheets += j.sheetsCount || 0;
    const mod = moduleStats[j.module] || { jobs: 0, pages: 0, sheets: 0, cards: 0, failed: 0 };
    mod.jobs += 1; mod.pages += j.pagesCount || 0; mod.sheets += j.sheetsCount || 0; mod.cards += j.cardsCount || 0;
    if (j.status === 'failed') mod.failed += 1;
    moduleStats[j.module] = mod;

    const d = new Date(j.submittedAt).toISOString().slice(0, 10);
    const dc = dailyMap.get(d) || { date: d, jobs: 0, pages: 0, sheets: 0 };
    dc.jobs += 1; dc.pages += j.pagesCount || 0; dc.sheets += j.sheetsCount || 0;
    dailyMap.set(d, dc);
  }

  return {
    shop: { ...safeShop, effectiveStatus: effectiveShopStatus(shop, trial, now) },
    trial,
    remainingDays: computeRemainingDays(trial?.trialExpiresAt ?? null, now),
    devices,
    totals: {
      totalJobs: jobs.length,
      totalPages,
      totalSheets,
      failedJobs: jobs.filter((j) => j.status === 'failed').length,
      completedJobs: jobs.filter((j) => j.status === 'completed').length,
      submittedJobs: jobs.filter((j) => j.status === 'submitted').length,
    },
    moduleStats,
    daily: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    recentFailedJobs: jobs.filter((j) => j.status === 'failed').slice(0, 30),
    recentJobs: jobs.slice(0, 50),
  };
}
