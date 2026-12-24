import type { FeedParams } from './feed-address';

/** The version every token of today carries. */
export const FEED_TOKEN_VERSION = 1;

/**
 * What a browser presents to a site's gate: who is asking, and for which
 * parameters. `idToken` is the Cognito ID token, or the empty string for a
 * caller without a session.
 */
export interface FeedToken {
  readonly v: typeof FEED_TOKEN_VERSION;
  readonly idToken: string;
  readonly params: FeedParams;
}

function toBase64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(encoded: string): string {
  const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, (character): number => character.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** A JSON value in the base64url form the connection protocol carries, without padding. */
export function encodeBase64UrlJson(value: unknown): string {
  return toBase64Url(JSON.stringify(value));
}

/** The text a browser sends for a caller and the parameters it asks for. */
export function encodeFeedToken(caller: { readonly idToken: string; readonly params: FeedParams }): string {
  const token: FeedToken = { v: FEED_TOKEN_VERSION, idToken: caller.idToken, params: caller.params };
  return encodeBase64UrlJson(token);
}

/**
 * Read a token back, or `null` for text that is no token of a version this
 * reader knows. The parameters are only checked to be an object: whether
 * they name a stream of the feed is for the feed's own schema to say.
 */
export function decodeFeedToken(encoded: string): FeedToken | null {
  let value: unknown;
  try {
    value = JSON.parse(fromBase64Url(encoded));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { v, idToken, params } = value as Record<string, unknown>;
  if (v !== FEED_TOKEN_VERSION || typeof idToken !== 'string') {
    return null;
  }
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    return null;
  }
  return { v, idToken, params: params as FeedParams };
}
