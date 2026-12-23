export const STORED_DEFAULT_POOL_API_VERSION = '2026-12-22' as const;

/**
 * Versioned record, kept beside the stored sessions, of the pool that was the
 * site's default when its session was stored. Only the site's manifest names
 * the default pool, so without a connection this record is what finds the
 * session of `walde.auth()`. It holds a pool name and no secret.
 */
export interface StoredDefaultPoolV1 {
  readonly apiVersion: typeof STORED_DEFAULT_POOL_API_VERSION;
  readonly pool: string;
}

/**
 * Parses and validates a serialized `StoredDefaultPoolV1`. Returns `null` on
 * malformed JSON, unknown `apiVersion`, or a missing or empty pool name.
 */
export function parseStoredDefaultPool(raw: string): StoredDefaultPoolV1 | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (record.apiVersion !== STORED_DEFAULT_POOL_API_VERSION) {
    return null;
  }
  if (typeof record.pool !== 'string' || record.pool.length === 0) {
    return null;
  }
  return { apiVersion: record.apiVersion, pool: record.pool };
}
