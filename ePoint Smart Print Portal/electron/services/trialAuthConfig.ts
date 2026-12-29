/**
 * PUBLIC configuration for ePoint Smart Print Portal 15-Day Shop Testing Auth.
 *
 * SEPARATION GUARANTEE:
 * - Kept strictly separate from future commercial Activation Key licensing
 *   (`electron/services/licenseConfig.ts` & `licenseService.ts`).
 * - ONLY the Ed25519 PUBLIC verification key belongs here.
 * - NEVER embed MongoDB credentials, admin passwords, session secrets,
 *   or the private signing key in the desktop application.
 */

export const TRIAL_AUTH_ENABLED = true;

export const TRIAL_PUBLIC_KEY_PEM =
  '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEABaNJPEJuikMMeIa3l3XhBKl1WRqV6kd+sbJ2nwGBIR4=\n-----END PUBLIC KEY-----\n';

/**
 * Production HTTPS URL of the deployed `ePoint-Printing-Admin` server
 * (e.g. "https://trial-admin.yourdomain.com").
 * Leave empty until deployed; shop admins can also configure the server URL
 * directly on the Shop Login screen.
 */
export const DEFAULT_TRIAL_SERVER_URL = '';

export const TRIAL_LEASE_PREFIX = 'EPOINT_TRIAL1';
export const TRIAL_CHECK_INTERVAL_HOURS = 6;
export const TRIAL_GRACE_PERIOD_HOURS = 12;
