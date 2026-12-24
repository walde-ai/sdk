import { sha256Hex } from './sha256-hex';

/** How long one generation of a stream lasts. */
export const FEED_GENERATION_SECONDS = 900;
/** How long before the end of a generation the gate admits a subscription to the next one. */
export const FEED_RENEWAL_WINDOW_SECONDS = 150;
/** The most UTF-8 bytes the canonical form of a feed's parameters holds. */
export const FEED_MAX_PARAMS_BYTES = 1024;
/** The hexadecimal characters of the parameters' hash in a path: 192 bits, within the 50 characters of a segment. */
export const FEED_PARAMS_HASH_LENGTH = 48;

/** The value of one parameter of a feed. */
export type FeedParamValue = string | number | boolean;
/** The parameters of one stream; an empty object for a feed without parameters. */
export type FeedParams = Readonly<Record<string, FeedParamValue>>;

/** One stream at one moment: a feed, a generation, and the hash of the parameters. */
export interface FeedAddress {
  readonly feed: string;
  readonly generation: number;
  readonly params: FeedParams;
}

/** A path read back into its segments. */
export interface FeedChannelSegments {
  readonly feed: string;
  readonly generation: number;
  readonly paramsHash: string;
}

const CHANNEL_PATH_PATTERN = /^\/([^/]+)\/(0|[1-9][0-9]{0,15})\/([^/]+)$/;

function isParamValue(value: unknown): value is FeedParamValue {
  return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
}

/**
 * Why `params` cannot name a stream, in words a refusal quotes, or `null`
 * when it can: a plain object whose values are strings, finite numbers or
 * booleans, at most 1,024 bytes in canonical form. A value that is
 * `undefined` counts as left out.
 */
export function feedParamsProblem(params: unknown): string | null {
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    return `the parameters are ${params === null ? 'null' : Array.isArray(params) ? 'an array' : typeof params}, not an object`;
  }
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && !isParamValue(value)) {
      return `the parameter "${name}" is ${describeParam(value)}, not a string, a finite number or a boolean`;
    }
  }
  const bytes = new TextEncoder().encode(canonicalFeedParams(params as FeedParams)).length;
  if (bytes > FEED_MAX_PARAMS_BYTES) {
    return `the parameters serialize to ${bytes} bytes, over the ${FEED_MAX_PARAMS_BYTES} a feed allows`;
  }
  return null;
}

function describeParam(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'number') {
    return String(value);
  }
  return Array.isArray(value) ? 'an array' : typeof value;
}

/**
 * The one form equal parameters share, whatever order they were written in:
 * the pairs of name and value sorted by name in code unit order, as a JSON
 * array without whitespace. A pair whose value is `undefined` is left out,
 * and a feed without parameters is the empty array.
 */
export function canonicalFeedParams(params: FeedParams): string {
  const pairs = Object.entries(params)
    .filter(([, value]): boolean => value !== undefined)
    .sort(([left], [right]): number => (left < right ? -1 : left > right ? 1 : 0));
  return JSON.stringify(pairs);
}

/** The hash a path carries for these parameters. */
export function feedParamsHash(params: FeedParams): string {
  return sha256Hex(canonicalFeedParams(params)).slice(0, FEED_PARAMS_HASH_LENGTH);
}

/** The generation in force at an instant: the whole 900-second periods since the Unix epoch. */
export function feedGenerationAt(epochMs: number): number {
  return Math.floor(epochMs / 1000 / FEED_GENERATION_SECONDS);
}

/** The instant a generation ends, in milliseconds since the epoch. */
export function feedGenerationEndMs(generation: number): number {
  return (generation + 1) * FEED_GENERATION_SECONDS * 1000;
}

/**
 * The path a stream's messages travel on during one generation:
 * `/<feed>/<generation>/<hash>`. The publisher, the gate and the browser
 * compute it with this one function, so they agree without exchanging it.
 */
export function feedChannelPath(address: FeedAddress): string {
  return `/${address.feed}/${address.generation}/${feedParamsHash(address.params)}`;
}

/** The segments of a stream's path, or `null` when the text is no such path. */
export function parseFeedChannelPath(path: string): FeedChannelSegments | null {
  const match = CHANNEL_PATH_PATTERN.exec(path);
  if (match === null) {
    return null;
  }
  return { feed: match[1], generation: Number(match[2]), paramsHash: match[3] };
}
