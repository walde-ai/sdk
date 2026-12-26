import { WaldeConfigurationError } from '@/sdk/domain/errors/walde-configuration-error';
import type { WaldeApiUser, WaldeAuthRule } from './auth-rule';
import { FEED_MAX_PARAMS_BYTES } from './feed-address';
import { FEED_GATE_TASK_NAME } from './feed-gate';
import { WaldeFeedGrant } from './feed-grant';
import { createHandlerCloud } from './grant/handler-cloud-binding';
import type { WaldeGrantedCloud } from './grant/walde-cloud-types';
import type { WaldeAnyGrant } from './grant/walde-grant';
import { WaldeGrantSet } from './grant/walde-grant-set';
import type { WaldeInputSchema } from './task-input';

/** The most UTF-8 bytes one message of a feed serializes to. */
export const FEED_MAX_MESSAGE_BYTES = 65_536;

const EMPTY_PERMISSIONS: readonly never[] = Object.freeze([]);

/**
 * The brands of `WaldeFeed.ANY_PARAMS` and of the base class's `authorize`.
 * They are global symbols, so a second copy of the SDK in a bundle
 * recognizes the values the first one made.
 */
const ANY_PARAMS_BRAND: unique symbol = Symbol.for('walde.feed.any-params');
const UNDECLARED_AUTHORIZE_BRAND: unique symbol = Symbol.for('walde.feed.undeclared-authorize');

/** The type of `WaldeFeed.ANY_PARAMS`: a check that admits every caller the feed's rule admits. */
export type WaldeFeedAnyParams = (() => Promise<boolean>) & { readonly [ANY_PARAMS_BRAND]: true };

/** The type a schema answers for a value it accepts. */
type SchemaOutput<TSchema> = TSchema extends WaldeInputSchema<infer TOutput> ? TOutput : never;

/** The type a schema accepts, where the schema names it (zod does), or else the type it answers. */
type SchemaInput<TSchema> = TSchema extends { readonly _input: infer TInput } ? TInput : SchemaOutput<TSchema>;

/** The parameters of a feed class's instance; `undefined` for a feed without any. */
export type WaldeFeedParamsOf<TFeed> = TFeed extends { readonly params: infer TSchema } ? SchemaOutput<TSchema> : never;

/** What a listener of a feed receives: the message as its schema answers it. */
export type WaldeFeedMessageOf<TFeed> = TFeed extends { readonly message: infer TSchema } ? SchemaOutput<TSchema> : never;

/** What a publisher of a feed passes: the message as its schema accepts it. */
export type WaldeFeedMessageInputOf<TFeed> = TFeed extends { readonly message: infer TSchema } ? SchemaInput<TSchema> : never;

/**
 * The one who asks to listen to a stream, as `authorize` receives it.
 * `params` are the feed's parameters. `user` is the verified user under a
 * rule that requires one, an `Option` under `optional()`, and `never` under
 * `public()`.
 */
export interface WaldeFeedSubscriber<TFeed extends { readonly params: unknown; readonly auth: WaldeAuthRule }> {
  readonly user: WaldeApiUser<TFeed['auth']>;
  readonly params: SchemaOutput<TFeed['params']>;
}

/** The identity a published message carries. */
export interface WaldeFeedReceipt {
  /** A UUID, the same a listener receives with the message. */
  readonly id: string;
  /** ISO 8601 in UTC with milliseconds. */
  readonly publishedAt: string;
}

function branded<TBrand extends symbol, TCheck extends () => Promise<boolean>>(brand: TBrand, check: TCheck): TCheck & { readonly [K in TBrand]: true } {
  Object.defineProperty(check, brand, { value: true });
  return Object.freeze(check) as TCheck & { readonly [K in TBrand]: true };
}

const ANY_PARAMS: WaldeFeedAnyParams = branded(ANY_PARAMS_BRAND, async (): Promise<boolean> => true);

function carries(value: unknown, brand: symbol): boolean {
  return typeof value === 'function' && (value as unknown as Record<symbol, unknown>)[brand] === true;
}

/** Whether `authorize` is the constant `WaldeFeed.ANY_PARAMS`. */
export function isAnyParamsCheck(value: unknown): boolean {
  return carries(value, ANY_PARAMS_BRAND);
}

/** Whether `authorize` is the one the base class defines, so the feed declares none. */
export function isUndeclaredCheck(value: unknown): boolean {
  return carries(value, UNDECLARED_AUTHORIZE_BRAND);
}

/**
 * `WaldeFeed`, the base class of every feed a project declares: a typed
 * stream of messages from server code to the browsers that listen at that
 * moment. A handler publishes with `this.cloud().feed(OrderStatus, params)`,
 * and a page listens with `walde.feed('order-status', params)`. Nothing is
 * stored: a browser that is not connected does not receive the message
 * later.
 *
 * A feed is one file under `dev/cloud/src/feeds` exporting one class that
 * extends this one, named as the PascalCase form of the file name with no
 * suffix. It declares `params`, `message` and `auth`; a feed that has
 * parameters and is not public also declares `authorize`.
 *
 * The class is browser-safe, so a page can name a feed's types.
 */
export abstract class WaldeFeed {
  /** The `authorize` of a feed whose every admitted caller may use any parameters. */
  static readonly ANY_PARAMS: WaldeFeedAnyParams = ANY_PARAMS;
  /** The most UTF-8 bytes one message serializes to. */
  static readonly MAX_MESSAGE_BYTES: number = FEED_MAX_MESSAGE_BYTES;
  /** The most UTF-8 bytes the parameters serialize to. */
  static readonly MAX_PARAMS_BYTES: number = FEED_MAX_PARAMS_BYTES;

  /**
   * What tells one stream of the feed from another: an object schema whose
   * values are strings, finite numbers or booleans, or `WaldeInput.none()`
   * for a feed with one stream. The schema may refuse a value and may not
   * change one, because the page names the stream without it.
   */
  abstract readonly params: WaldeInputSchema<unknown>;

  /** The schema of a message: a JSON object of at most `WaldeFeed.MAX_MESSAGE_BYTES`. */
  abstract readonly message: WaldeInputSchema<unknown>;

  /** Who may listen, built with `WaldeAuth`. A feed has no default rule. */
  abstract readonly auth: WaldeAuthRule;

  /** The grants `authorize` uses through `this.cloud()`. A feed cannot publish, so a feed grant is refused here. */
  readonly permissions: readonly WaldeAnyGrant[] = EMPTY_PERMISSIONS;

  /**
   * Whether one caller the rule admitted may listen with these parameters.
   * It runs before every subscription is accepted, and again at each
   * renewal. Answering `false`, throwing, and taking longer than eight
   * seconds each refuse the subscription.
   */
  authorize(_subscriber: WaldeFeedSubscriber<this>): Promise<boolean> {
    return Promise.reject(new WaldeConfigurationError(`The feed ${this.constructor.name} declares no authorize.`));
  }

  /**
   * The cloud client of `authorize`, typed from this feed's
   * `readonly permissions`, as a handler's is.
   */
  cloud<TGrants extends readonly WaldeAnyGrant[]>(
    this: { readonly permissions: TGrants },
  ): WaldeGrantedCloud<TGrants[number]> {
    const grants = WaldeGrantSet.fromPermissions(this.permissions, this.constructor.name);
    return createHandlerCloud(grants, FEED_GATE_TASK_NAME) as unknown as WaldeGrantedCloud<TGrants[number]>;
  }

  /**
   * Start a permission grant for this feed. Chain `.publish()` and place the
   * result in a handler's `readonly permissions`.
   */
  static grant<TFeedClass extends WaldeFeedClass>(this: TFeedClass): WaldeFeedGrant<TFeedClass, never> {
    return new WaldeFeedGrant<TFeedClass, never>(this, []);
  }
}

branded(UNDECLARED_AUTHORIZE_BRAND, WaldeFeed.prototype.authorize as () => Promise<boolean>);

/**
 * An instance of any feed class. `authorize` takes `never` here, because
 * each feed's takes the subscriber of its own rule and parameters.
 */
export interface WaldeFeedInstance {
  readonly params: WaldeInputSchema<unknown>;
  readonly message: WaldeInputSchema<unknown>;
  readonly auth: WaldeAuthRule;
  readonly permissions: readonly WaldeAnyGrant[];
  authorize(subscriber: never): Promise<boolean>;
}

/** Any feed class: what `this.cloud().feed(...)` and `WaldeFeed.grant()` accept. */
export type WaldeFeedClass = abstract new () => WaldeFeedInstance;
