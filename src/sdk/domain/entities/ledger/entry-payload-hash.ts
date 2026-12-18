/**
 * The canonical JSON of a value (RFC 8785): object members sorted by their
 * keys' UTF-16 code units, recursively, arrays in order, strings and numbers
 * as `JSON.stringify` writes them, and no whitespace. Two objects that
 * differ only in member order serialize alike.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'bigint') {
      return JSON.stringify(value.toString());
    }
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

/** The fields of an entry the payload hash covers, amounts as decimal strings. */
export interface LedgerHashedPayload {
  readonly id: string;
  readonly date: string;
  readonly description: string;
  readonly lines: readonly { account: string; currency: string; debit: string; credit: string; memo: string }[];
  readonly metadata: Record<string, unknown>;
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * `entryPayloadHash`: the hex SHA-256 of the canonical JSON of an entry's
 * `id`, `date`, `description`, `lines` and `metadata`. It decides whether a
 * repeated `id` is the same post (`duplicate`) or another one
 * (`idempotency-conflict`). `postedBy` and `recordedAt` are not part of it,
 * so a retry by another user or at another time is still the same post.
 * It runs on the Web Crypto API, present in Node.js and in browsers.
 */
export async function entryPayloadHash(payload: LedgerHashedPayload): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> } } }).crypto?.subtle;
  if (subtle === undefined) {
    throw new Error('The Web Crypto API (globalThis.crypto.subtle) is required to hash a ledger entry.');
  }
  const canonical = canonicalJson({
    id: payload.id,
    date: payload.date,
    description: payload.description,
    lines: payload.lines.map((line) => ({ account: line.account, currency: line.currency, debit: line.debit, credit: line.credit, memo: line.memo })),
    metadata: payload.metadata,
  });
  return hex(await subtle.digest('SHA-256', new TextEncoder().encode(canonical)));
}
