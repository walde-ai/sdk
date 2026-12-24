import { type Option, none, some } from '@/std';

import type { CloudApiAuthRule } from './cloud-api-auth-rule';
import type { TaskKind } from './task-context';

/**
 * The brands of a raw request and of its schema. They are registered symbols,
 * and nothing checks with `instanceof`: under `walde dev` the request comes
 * from the CLI's copy of the SDK and the schema from the project's copy.
 */
export const RAW_REQUEST_BRAND: unique symbol = Symbol.for('@walde.ai/sdk/raw-request') as never;
export const RAW_REQUEST_SCHEMA_BRAND: unique symbol = Symbol.for('@walde.ai/sdk/raw-request-schema') as never;

/** The header the platform keeps from the handler: a browser's cookies are no part of a webhook. */
const COOKIE_HEADER = 'cookie';

export interface WaldeRawRequestParams {
  readonly method: string;
  readonly path: string;
  readonly query: string;
  /** The headers in any letter case. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

/** What makes a type a raw request, whichever copy of the SDK declares it. */
export interface RawRequestShape {
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  header(name: string): unknown;
  text(): string;
}

/** Whether a registered input is a raw request; `any` is not. */
export type IsRawRequestInput<TInput> = 0 extends 1 & TInput
  ? false
  : [TInput] extends [RawRequestShape] ? true : false;

function normalizeHeaders(headers: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const values = new Map<string, string>();
  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase();
    if (key === COOKIE_HEADER) {
      continue;
    }
    const previous = values.get(key);
    values.set(key, previous === undefined ? value : `${previous},${value}`);
  }
  return Object.freeze(Object.fromEntries(values));
}

/**
 * The HTTP request of a public Cloud API as it arrived, neither parsed nor
 * validated: the input of an API that declares `WaldeInput.rawRequest()`, so
 * its handler can check a webhook's signature over the exact bytes.
 *
 * The values are private fields, and `toJSON` answers the method, the path
 * and the size of the body alone, so a handler that logs the whole request by
 * mistake writes no payload, header or query string.
 */
export class WaldeRawRequest {
  readonly #method: string;
  readonly #path: string;
  readonly #query: string;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #body: Uint8Array;

  constructor(params: WaldeRawRequestParams) {
    this.#method = params.method;
    this.#path = params.path;
    this.#query = params.query;
    this.#headers = normalizeHeaders(params.headers);
    // A copy of its own: a Node buffer may be a view over a shared pool.
    this.#body = new Uint8Array(params.body);
  }

  /** @internal */
  get [RAW_REQUEST_BRAND](): true {
    return true;
  }

  /** `GET` or `POST`. */
  get method(): string {
    return this.#method;
  }

  /** The path the sender called, such as `/_walde/api/stripe-webhook`, without the query string. */
  get path(): string {
    return this.#path;
  }

  /** The query string as sent, without `?`; empty when there is none. */
  get query(): string {
    return this.#query;
  }

  /** The headers, with lower-case names. A repeated header is one value, joined with commas. */
  get headers(): Readonly<Record<string, string>> {
    return this.#headers;
  }

  /** The exact bytes of the body; empty when there is none. */
  get body(): Uint8Array {
    return this.#body;
  }

  /** One header, whatever the letter case of `name`. */
  header(name: string): Option<string> {
    const key = name.toLowerCase();
    return Object.hasOwn(this.#headers, key) ? some(this.#headers[key]) : none();
  }

  /** The body decoded as UTF-8. Check signatures on `body`, not on this. */
  text(): string {
    return new TextDecoder().decode(this.#body);
  }

  toJSON(): { readonly method: string; readonly path: string; readonly bodyBytes: number } {
    return { method: this.#method, path: this.#path, bodyBytes: this.#body.byteLength };
  }
}

function carries(value: unknown, brand: symbol): boolean {
  return typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[brand] === true;
}

/** Whether a value is a raw request, of this copy of the SDK or of another. */
export function isRawRequest(value: unknown): value is WaldeRawRequest {
  return carries(value, RAW_REQUEST_BRAND);
}

/** Whether an `inputSchema` is the one of `WaldeInput.rawRequest()`. */
export function isRawRequestSchema(inputSchema: unknown): boolean {
  return carries(inputSchema, RAW_REQUEST_SCHEMA_BRAND);
}

export interface RawRequestDeclaration {
  /** The task instance, duck-typed: its `inputSchema` is read. */
  readonly instance: unknown;
  readonly kind: TaskKind;
  /** The effective rule: the API's own, or the project's default. */
  readonly auth: Pick<CloudApiAuthRule, 'mode'>;
  /** The task file, as the message names it. */
  readonly file: string;
}

/** Whether a duck-typed task instance declares `WaldeInput.rawRequest()`. */
export function declaresRawRequest(instance: unknown): boolean {
  return typeof instance === 'object' && instance !== null
    && isRawRequestSchema((instance as { inputSchema?: unknown }).inputSchema);
}

/**
 * Why a task may not declare `WaldeInput.rawRequest()`; null when it may, or
 * declares another input. Only a public Cloud API receives a raw request.
 */
export function rawRequestRefusal(declaration: RawRequestDeclaration): string | null {
  if (!declaresRawRequest(declaration.instance)) {
    return null;
  }
  const opening = `The task file "${declaration.file}" declares WaldeInput.rawRequest(), but`;
  if (declaration.kind !== 'api') {
    return `${opening} it is not a Cloud API. Only a WaldeApi receives a raw request.`;
  }
  if (declaration.auth.mode !== 'public') {
    return `${opening} its auth rule is for signed-in users. A raw request is for callers outside Walde: declare readonly auth = WaldeAuth.public().`;
  }
  return null;
}
