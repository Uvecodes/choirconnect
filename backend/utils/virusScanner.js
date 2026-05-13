'use strict';

/**
 * Virus scanner utility — wraps the `clamscan` package (node-clam / ClamAV).
 *
 * VIRUS_SCAN_ENABLED=true  → scan every upload
 * VIRUS_SCAN_ENABLED=false → skip scanning (warns once at startup)
 *
 * VIRUS_SCAN_SOFT_FAIL=true  → if daemon is unreachable, log a warning and
 *                              ALLOW the upload (safe for development)
 * VIRUS_SCAN_SOFT_FAIL=false → if daemon is unreachable, BLOCK the upload (production)
 *
 * ClamAV daemon connection:
 *   CLAMAV_HOST    default: 127.0.0.1
 *   CLAMAV_PORT    default: 3310
 *   CLAMAV_SOCKET  optional: Unix socket path (takes precedence)
 *   CLAMAV_USE_CLI=true → fall back to clamscan CLI if daemon unavailable
 *
 * Windows setup:
 *   1. Download ClamAV for Windows from https://www.clamav.net/downloads
 *   2. Run "freshclam" to update virus definitions
 *   3. Start clamd daemon: clamd --config-file=clamd.conf
 *   4. Set VIRUS_SCAN_ENABLED=true in .env
 */

const ENABLED   = process.env.VIRUS_SCAN_ENABLED === 'true';
const SOFT_FAIL = process.env.VIRUS_SCAN_SOFT_FAIL !== 'false'; // default true (dev-safe)

let _initPromise = null;
let _clamscan    = null;
let _initError   = null;

async function _doInit() {
  if (!ENABLED) {
    console.warn(
      '[virusScanner] VIRUS_SCAN_ENABLED is not "true" — file scanning is DISABLED. ' +
      'Set VIRUS_SCAN_ENABLED=true and configure ClamAV to enable malware scanning.'
    );
    return;
  }

  try {
    const NodeClam = require('clamscan'); // eslint-disable-line global-require
    const useCli   = process.env.CLAMAV_USE_CLI === 'true';

    _clamscan = await new NodeClam().init({
      removeInfected:     false,
      quarantineInfected: false,
      debugMode:          false,
      clamscan:  { active: useCli },
      clamdscan: {
        socket:        process.env.CLAMAV_SOCKET || false,
        host:          process.env.CLAMAV_HOST   || '127.0.0.1',
        port:          parseInt(process.env.CLAMAV_PORT || '3310', 10),
        timeout:       30_000,
        localFallback: useCli,
        active:        true,
        bypassTest:    false,
      },
      preference: 'clamdscan',
    });

    console.log('[virusScanner] ClamAV daemon connected successfully.');
  } catch (err) {
    _initError = err;
    if (SOFT_FAIL) {
      console.warn(
        `[virusScanner] ClamAV daemon unavailable: ${err.message}. ` +
        'VIRUS_SCAN_SOFT_FAIL=true — uploads will be ALLOWED without scanning. ' +
        'Set VIRUS_SCAN_SOFT_FAIL=false in production.'
      );
    } else {
      console.error('[virusScanner] Failed to connect to ClamAV daemon:', err.message);
    }
  }
}

function _init() {
  if (!_initPromise) _initPromise = _doInit();
  return _initPromise;
}

/**
 * Scan a Buffer for malware.
 *
 * @param {Buffer} buffer        - file bytes to scan
 * @param {string} [name='file'] - display name for log messages
 * @returns {Promise<{ clean: boolean, virusName: string|null, skipped: boolean }>}
 * @throws {Error} status 503 if scanning enabled + daemon unavailable + SOFT_FAIL=false
 */
async function scanBuffer(buffer, name = 'file') {
  await _init();

  if (!ENABLED) return { clean: true, virusName: null, skipped: true };

  if (_initError || !_clamscan) {
    if (SOFT_FAIL) {
      console.warn(`[virusScanner] Skipping scan for "${name}" — ClamAV unavailable (soft-fail mode).`);
      return { clean: true, virusName: null, skipped: true };
    }
    const reason = _initError?.message || 'scanner not initialized';
    console.error(`[virusScanner] Blocking upload — ClamAV unavailable: ${reason}`);
    throw Object.assign(
      new Error('Virus scanning service is unavailable. Please try again later.'),
      { status: 503 }
    );
  }

  try {
    const { isInfected, viruses } = await _clamscan.scanBuffer(buffer);
    if (isInfected) {
      const virusName = viruses?.length > 0 ? viruses[0] : 'unknown';
      console.warn(`[virusScanner] Infected file blocked: "${name}" — ${virusName}`);
      return { clean: false, virusName, skipped: false };
    }
    return { clean: true, virusName: null, skipped: false };
  } catch (err) {
    if (SOFT_FAIL) {
      console.warn(`[virusScanner] Scan error for "${name}", allowing (soft-fail): ${err.message}`);
      return { clean: true, virusName: null, skipped: true };
    }
    console.error('[virusScanner] Scan error:', err.message);
    throw Object.assign(new Error('Virus scan failed. Please try again.'), { status: 503 });
  }
}

module.exports = { scanBuffer };
