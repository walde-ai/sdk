/** The version every envelope of today carries. */
export const FEED_ENVELOPE_VERSION = 1;

/**
 * What travels for one message of a feed: the message itself, and the
 * identity a listener recognizes a repeated delivery by. `id` stays the same
 * across the attempts of one publication.
 */
export interface FeedEnvelope {
  readonly v: typeof FEED_ENVELOPE_VERSION;
  /** A UUID. */
  readonly id: string;
  /** ISO 8601 in UTC with milliseconds. */
  readonly publishedAt: string;
  readonly message: Readonly<Record<string, unknown>>;
}

/**
 * Read an envelope from the JSON text a transport delivered, or `null` for
 * text that is no envelope of a version this reader knows: a page keeps
 * working when a later platform sends one it cannot read.
 */
export function parseFeedEnvelope(text: string): FeedEnvelope | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { v, id, publishedAt, message } = value as Record<string, unknown>;
  if (v !== FEED_ENVELOPE_VERSION || typeof id !== 'string' || typeof publishedAt !== 'string') {
    return null;
  }
  if (typeof message !== 'object' || message === null || Array.isArray(message)) {
    return null;
  }
  return { v, id, publishedAt, message: message as Record<string, unknown> };
}
