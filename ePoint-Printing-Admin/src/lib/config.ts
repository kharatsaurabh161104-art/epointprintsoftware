export const TRIAL_CONFIG = {
  defaultTrialDays: Math.max(1, Math.min(365, Number(process.env.DEFAULT_TRIAL_DAYS) || 15)),
  onlineCheckIntervalHours: Math.max(1, Math.min(24, Number(process.env.ONLINE_CHECK_INTERVAL_HOURS) || 6)),
  offlineGracePeriodHours: Math.max(1, Math.min(72, Number(process.env.OFFLINE_GRACE_PERIOD_HOURS) || 12)),
  maxDevicesPerShop: Math.max(1, Math.min(10, Number(process.env.MAX_DEVICES_PER_SHOP) || 2)),
  adminCookieName: 'epoint_admin_session',
  cookieSecure: process.env.COOKIE_SECURE !== 'false' && process.env.NODE_ENV === 'production',
};
