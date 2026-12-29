export type ShopStatus = 'pending_approval' | 'active' | 'blocked' | 'revoked' | 'expired' | 'rejected';
export type DeviceStatus = 'active' | 'deactivated' | 'released';
export type PrintModuleId =
  | 'document'
  | 'image'
  | 'passport'
  | 'aadhaar'
  | 'pan'
  | 'ayushman'
  | 'voter'
  | 'general';

export type JobReportStatus =
  | 'waiting'
  | 'processing'
  | 'submitted'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface AdminDoc {
  _id: string;
  username: string;
  email: string;
  name: string;
  passwordHash: string;
  role: 'super_admin';
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt: Date | null;
}

export interface ShopDoc {
  _id: string;
  shopCode: string; // e.g., EP-SHOP-1001
  shopName: string;
  ownerName: string;
  mobileNumber: string;
  email: string;
  address: string;
  username: string;
  passwordHash: string;
  status: ShopStatus;
  trialDurationDays: number;
  maxDevices: number;
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt: Date | null;
  lastOnlineAt: Date | null;
  lastAppVersion: string;
  notes: string;
  signupDeviceId?: string | null;
  hasPriorDeviceTrial?: boolean;
}

export interface ShopDeviceDoc {
  _id: string;
  shopId: string;
  deviceId: string; // EP-XXXX-XXXX-XXXX-XXXX
  deviceName: string;
  platform: string;
  appVersion: string;
  status: DeviceStatus;
  registeredAt: Date;
  lastOnlineAt: Date;
  deactivatedAt: Date | null;
  releasedAt: Date | null;
}

export interface TrialSubscriptionDoc {
  _id: string;
  shopId: string;
  durationDays: number;
  trialStartedAt: Date | null; // Strictly set on FIRST successful desktop login!
  trialExpiresAt: Date | null; // Server UTC timestamp
  status: 'pending_approval' | 'pending_first_login' | 'active' | 'expired' | 'blocked' | 'revoked' | 'rejected';
  extendedDaysTotal: number;
  updatedAt: Date;
}

export interface UsageEventDoc {
  _id: string;
  shopId: string;
  shopCode: string;
  shopName: string;
  deviceId: string;
  eventType: string;
  module: PrintModuleId;
  timestamp: Date;
  serverReceivedAt: Date;
  status: string;
  // Strictly non-sensitive counts & enums ONLY (no PII, filenames, or document content!)
  metadata: {
    fileFormat?: string;
    documentsCount?: number;
    imagesCount?: number;
    pagesCount?: number;
    sheetsCount?: number;
    copies?: number;
    printSides?: 'single' | 'duplex';
    paperSize?: string;
    printerModel?: string;
    scanMode?: string;
    enhancementUsed?: boolean;
    photoSize?: string;
    photoQty?: number;
    panOutputType?: 'photo' | 'signature';
    cardCategory?: 'aadhaar' | 'pan' | 'ayushman' | 'voter';
    cardsCount?: number;
    sidesCount?: number;
    exportType?: 'direct_print' | 'pdf' | 'jpg' | 'png';
    errorCode?: string;
    appVersion?: string;
  };
}

export interface PrintJobSummaryDoc {
  _id: string;
  shopId: string;
  shopCode: string;
  shopName: string;
  deviceId: string;
  jobShortId: string;
  module: PrintModuleId;
  fileFormat: string;
  documentsCount: number;
  pagesCount: number;
  sheetsCount: number;
  copies: number;
  printSides: 'single' | 'duplex';
  paperSize: string;
  printerModel: string;
  scanMode: string;
  photoSize: string;
  photoQty: number;
  cardCategory: string;
  cardsCount: number;
  status: JobReportStatus;
  errorCode: string;
  spoolerConfirmed: boolean;
  submittedAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
}

export interface ActivityLogDoc {
  _id: string;
  shopId: string;
  shopCode: string;
  shopName: string;
  deviceId: string;
  eventType: string;
  module: PrintModuleId;
  status: string;
  message: string;
  timestamp: Date;
  metadata: Record<string, string | number | boolean | null>;
}

export interface AdminAuditLogDoc {
  _id: string;
  adminId: string;
  adminUsername: string;
  action:
    | 'shop_created'
    | 'shop_approved'
    | 'shop_rejected'
    | 'shop_updated'
    | 'shop_activated'
    | 'shop_blocked'
    | 'shop_revoked'
    | 'shop_deleted'
    | 'password_reset'
    | 'trial_extended'
    | 'device_deactivated'
    | 'device_reactivated'
    | 'device_released'
    | 'admin_password_changed'
    | 'admin_login';
  targetShopId: string | null;
  targetShopCode: string | null;
  details: string;
  createdAt: Date;
}

export interface SignedTrialLeasePayload {
  v: 1;
  jti: string;
  shopId: string;
  shopCode: string;
  shopName: string;
  username: string;
  deviceId: string;
  status: ShopStatus;
  trialDurationDays: number;
  trialStartedAt: string;
  trialExpiresAt: string;
  serverTimeUtc: string;
  checkIntervalHours: number;
  gracePeriodHours: number;
  nextCheckAt: string;
  graceExpiresAt: string;
}
