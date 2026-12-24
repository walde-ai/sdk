import { readActiveApiCaller } from './api-caller-slot';
import {
  DEFAULT_API_AUTH_RULE,
  type WaldeApiUser,
  type WaldeAuthRule,
} from './auth-rule';
import type { HttpApiTriggerSource } from './task-invocation';
import { WaldeTask } from './task';
import { WaldeTrigger } from './task-trigger';

/**
 * The input contract of every Task, HTTP or not. The schema types live in
 * their own module, free of imports, so the store and environment surfaces
 * can read them without a cycle.
 */
export type { WaldeInputIssue, WaldeInputSchema, WaldeInputSchemaResult } from './task-input';

/**
 * Abstract base class for user-defined Walde Cloud APIs: the HTTP
 * specialization of a Task.
 *
 * Extend this class in `dev/cloud/src/tasks/` to implement a backend
 * function the frontend reaches over HTTP. The concrete input and output
 * types are carried as type parameters and used for type-checking at the
 * call site in the UI via `WaldeApiRegistry`.
 *
 * Every concrete handler declares an `inputSchema`: the platform validates
 * every incoming request body against it before the handler runs (malformed
 * requests are rejected with a typed 400 response and never reach user code).
 * An API that takes no input declares a schema accepting only `undefined`.
 *
 * The specialization is exclusive. An API is reached over HTTP and only over
 * HTTP: its trigger is sealed to the HTTP request, its handler's output is
 * the response body, and its context is the request's. Work that another
 * condition starts is a plain `WaldeTask`; logic the two share lives in an
 * interactor under `dev/cloud/src/domain/` that both call.
 */
export abstract class WaldeApi<TInput = undefined, TOutput = void> extends WaldeTask<TInput, TOutput, HttpApiTriggerSource> {
  /** An API is always of kind `api`. */
  readonly taskKind = 'api' as const;

  /** An API has exactly one trigger: the HTTP request, whose input is the request body alone. */
  readonly triggers: readonly WaldeTrigger<'http-api', never>[] = Object.freeze([WaldeTrigger.httpApi()]);

  /**
   * The authentication and authorization rule for this Cloud API, built with
   * `WaldeAuth` (for example `WaldeAuth.public()`, `WaldeAuth.optional()`, or
   * `WaldeAuth.groups('admin')`). Defaults to a package-internal marker that
   * keeps handlers public on projects with no user pools and requires a
   * signed-in user of the default pool once any user pool is declared.
   */
  readonly auth: WaldeAuthRule = DEFAULT_API_AUTH_RULE;

  /**
   * What follows `/_walde/api/` in the URL of this API, such as
   * `webhooks/stripe`. It replaces the API's name there. It does not make the
   * API public: that is what `auth` says. Without it, the API's name is used.
   */
  readonly path?: string;

  /**
   * Returns the verified caller of the current Cloud API request, typed from
   * this handler's `readonly auth` declaration:
   * - Default (on a project with pools) or any required rule: `WaldeUser` (or
   *   a union of `WaldeUser`s narrowed with `isFrom(PoolClass)` for multi-pool
   *   `anyOf`)
   * - `WaldeAuth.optional()` / `WaldeAuth.pool(P).optional()`: `Option<WaldeUser>`
   * - `WaldeAuth.public()` (or no `auth` on a project without pools): `never`
   */
  user<TAuth extends WaldeAuthRule>(
    this: { readonly auth: TAuth },
  ): WaldeApiUser<TAuth> {
    const handlerName = this.constructor?.name ?? 'WaldeApi';
    return readActiveApiCaller(handlerName) as WaldeApiUser<TAuth>;
  }
}

/**
 * Augmentable registry interface that maps camelCase API method names to their
 * input/output type pairs.  The CLI manages the augmentation file at
 * `dev/ui/types/walde-cloud-api/index.d.ts`; users must not edit it by hand.
 *
 * @example
 * // auto-managed by `walde task create`
 * declare module '@walde.ai/sdk' {
 *   interface WaldeApiRegistry {
 *     myApi: { input: MyApiInput; output: MyApiOutput };
 *   }
 * }
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface WaldeApiRegistry {}

/** The leaves `WaldeApiInput` keeps as they are: primitives, dates, and functions. */
type WaldeApiInputLeaf =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  | Date
  | ((...args: never[]) => unknown);

/**
 * The type a Cloud API call accepts for a registered input `T`: `T` with every
 * array, tuple, and object property made `readonly`, at every depth. A call
 * never mutates its input, so a caller holding `readonly T[]` (a Vue store's
 * usual choice) passes it as it is, and a mutable value still fits, because a
 * mutable array is assignable to a readonly one. Element and property types
 * are unchanged, so a wrong value is still refused. Unions are mapped member
 * by member, and primitives (branded ones included), dates, and functions are
 * kept. The registry's output types are not mapped.
 */
export type WaldeApiInput<T> = T extends WaldeApiInputLeaf
  ? T
  : { readonly [K in keyof T]: WaldeApiInput<T[K]> };
