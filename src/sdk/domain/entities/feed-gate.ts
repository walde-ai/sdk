/**
 * The name of the task that decides who may listen to a site's feeds. The
 * push builds it from the project's feeds, so no task file may take it.
 */
export const FEED_GATE_TASK_NAME = 'walde-feed-gate';

/** The kind of that task in the deploy manifest. */
export const FEED_GATE_TASK_KIND = 'feed-gate' as const;

/** How long `authorize` may take. AppSync gives up on the gate after ten seconds, and nothing would be logged then. */
export const FEED_AUTHORIZE_TIMEOUT_MS = 8_000;

/** What a caller asks the gate for. Anything that is neither is refused. */
export type FeedGateOperation = 'connect' | 'subscribe' | 'other';

/** Why the gate refused a caller, as its log names it. The browser never learns it. */
export type FeedRefusalReason =
  | 'token-malformed'
  | 'unknown-feed'
  | 'generation-closed'
  | 'unauthenticated'
  | 'forbidden'
  | 'params-invalid'
  | 'path-mismatch'
  | 'authorize-refused'
  | 'operation-refused';
