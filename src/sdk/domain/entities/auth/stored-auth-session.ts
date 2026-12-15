export const STORED_AUTH_SESSION_API_VERSION = '2026-12-12' as const;

/**
 * Versioned session payload persisted in `localStorage` under
 * `walde.auth.<pool>`.
 */
export interface StoredAuthSessionV1 {
  readonly apiVersion: typeof STORED_AUTH_SESSION_API_VERSION;
  readonly userPoolId: string;
  readonly clientId: string;
  readonly idToken: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
}

/**
 * Parses and validates a serialized `StoredAuthSessionV1`. Returns `null` on
 * malformed JSON, unknown `apiVersion`, or missing/mistyped fields.
 */
export function parseStoredAuthSession(raw: string): StoredAuthSessionV1 | null {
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
  if (record.apiVersion !== STORED_AUTH_SESSION_API_VERSION) {
    return null;
  }

  if (
    typeof record.userPoolId !== 'string' ||
    record.userPoolId.length === 0 ||
    typeof record.clientId !== 'string' ||
    record.clientId.length === 0 ||
    typeof record.idToken !== 'string' ||
    record.idToken.length === 0 ||
    typeof record.accessToken !== 'string' ||
    record.accessToken.length === 0 ||
    typeof record.refreshToken !== 'string' ||
    record.refreshToken.length === 0 ||
    typeof record.expiresAt !== 'number' ||
    !Number.isFinite(record.expiresAt)
  ) {
    return null;
  }

  return {
    apiVersion: STORED_AUTH_SESSION_API_VERSION,
    userPoolId: record.userPoolId,
    clientId: record.clientId,
    idToken: record.idToken,
    accessToken: record.accessToken,
    refreshToken: record.refreshToken,
    expiresAt: record.expiresAt,
  };
}
