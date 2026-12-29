/**
 * PUBLIC verification configuration for ePoint Smart Print Portal licensing.
 *
 * SECURITY:
 * - ONLY the Ed25519 PUBLIC key belongs in this file.
 * - NEVER place the private signing key, admin password, or master keys here.
 * - Generated via licensing-server/export-public-key.mjs (safe to ship inside app.asar).
 */

export const LICENSE_PUBLIC_KEY_PEM = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA6EOWl6d5+uL8VWhC0qPfzmTU4ps7L0h/peTOgkKsFP4=\n-----END PUBLIC KEY-----\n";

/**
 * Optional default HTTPS endpoint for your independent licensing server
 * (e.g. "https://license.yourdomain.com"). Users can also enter an HTTPS server URL
 * on the activation screen; tokens are ALWAYS verified against the embedded public key above.
 */
export const DEFAULT_LICENSE_SERVER_URL = "";

/**
 * TEMPORARY TESTING MODE SWITCH
 *
 * Set to `false` to disable the activation screen, online verification, device binding,
 * and license checks during local testing. All reusable licensing code (licenseService.ts,
 * deviceId.ts, ActivationPage.tsx, and licensing-server/) remains intact and can be
 * re-enabled for commercial/private distribution simply by changing this flag back to `true`.
 */
export const LICENSING_ENABLED = false;

export const LICENSE_CHECK_INTERVAL_DAYS = 7;
export const LICENSE_GRACE_PERIOD_DAYS = 30;
