import { COMPLETION_TOKEN_MASK } from './mask-completion-tokens';

/** What a callback step passes on to the system that has to answer it. Whoever has one of the two can answer, once. */
export interface WaldeCompletionToken {
  /** The token itself, for a system that sends an `Authorization` header. */
  readonly value: string;
  /** The complete address that takes the answer. It contains the token. */
  readonly callbackUrl: string;
}

/** The token and its address, as the message of an attempt brings them. */
export interface CompletionTokenGrant {
  readonly token: string;
  readonly url: string;
}

/** Hides its two members from everything that writes the whole object: a text, JSON, the console, and a copy. */
class CompletionToken implements WaldeCompletionToken {
  readonly #grant: CompletionTokenGrant;

  constructor(grant: CompletionTokenGrant) {
    this.#grant = grant;
    Object.freeze(this);
  }

  get value(): string {
    return this.#grant.token;
  }

  get callbackUrl(): string {
    return this.#grant.url;
  }

  toString(): string {
    return COMPLETION_TOKEN_MASK;
  }

  toJSON(): string {
    return COMPLETION_TOKEN_MASK;
  }

  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return COMPLETION_TOKEN_MASK;
  }
}

/**
 * The tokens by the context of their invocation. The task does not hold its
 * token, because one instance serves several invocations at once, and the
 * context does not, because handlers log it.
 */
const tokens = new WeakMap<object, WaldeCompletionToken>();

export function bindCompletionToken(context: object, grant: CompletionTokenGrant): void {
  tokens.set(context, new CompletionToken(grant));
}

/** The token of the invocation that has this context, or null when its message brought none. */
export function completionTokenOf(context: object): WaldeCompletionToken | null {
  return tokens.get(context) ?? null;
}
