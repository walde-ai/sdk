/**
 * The names of the AppSync Events realtime protocol that a client and a
 * server agree on. The page's transport and the local server of `walde dev`
 * both read them here.
 */
export const APPSYNC_EVENTS_SUBPROTOCOL = 'aws-appsync-event-ws';
/** The prefix of the subprotocol that carries the host and the caller's token, in base64url. */
export const APPSYNC_HEADER_SUBPROTOCOL_PREFIX = 'header-';
/** How long a connection may stay silent, when the acknowledgement does not say. */
export const APPSYNC_CONNECTION_TIMEOUT_MS = 300_000;

/** The error type of a gate that refused, and of one that gave no answer AppSync can read in time. */
export const APPSYNC_REFUSED_ERROR = 'UnauthorizedException';
/** The error type of a gate that threw. */
export const APPSYNC_GATE_FAILED_ERROR = 'AuthorizerFailureException';

export interface AppSyncAuthorization {
  readonly host: string;
  readonly Authorization: string;
}

/** One message of the protocol, in either direction, read without trusting any of it. */
export type AppSyncFrame = Readonly<Record<string, unknown>> & { readonly type: string };

/** Read a frame, or `null` for text that is none. */
export function parseAppSyncFrame(text: string): AppSyncFrame | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  return typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string' ? (value as AppSyncFrame) : null;
}
