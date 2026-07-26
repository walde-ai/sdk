/**
 * Env-guarded structured debug logger for the SDK.
 *
 * The SDK is a public library with no injected Logger port, so debug
 * instrumentation writes a single JSON line to stderr (never stdout, which the
 * CLI owns for its own output). It is a no-op unless `WALDE_SDK_DEBUG` is set,
 * so it has zero impact on normal CLI/SDK operation and on end users.
 *
 * It exists to troubleshoot the cloud API push pipeline (bundle building,
 * directory enumeration, manifest upload) where the only execution environment
 * that reproduces the failure is the remote CI build, whose build log is the
 * only place the data can be observed.
 */
export function debugLog(message: string, fields: Record<string, unknown> = {}): void {
  if (!process.env.WALDE_SDK_DEBUG) {
    return;
  }
  const entry = {
    timestamp: new Date().toISOString(),
    severity: 'DEBUG',
    source: 'walde-sdk',
    message,
    ...fields,
  };
  process.stderr.write(JSON.stringify(entry) + '\n');
}
