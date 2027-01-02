import { type StripeAnswer, type StripeRefusal, type WaldeStripeCode, isWaldeStripeCode, stripeAnswerOfRefusal } from '@/sdk/domain/entities/stripe/stripe-answer';
import type { StripeRequest } from '@/sdk/domain/entities/stripe/stripe-request';
import { WaldeConfigurationError, WaldeStripeAccessError, WaldeStripeError, WaldeSystemError } from '@/sdk/domain/errors';
import type { WaldeError, WaldeStripeErrorReason } from '@/sdk/domain/errors';
import type { IStripeGateway, StripeInvocation, WaldeStripeAccountDetails } from '@/sdk/domain/ports/out/stripe-gateway';

import { CallTime } from './call-time';
import type { TaskCallLimits, WaldeReply } from './post-to-walde';
import { TaskCalls, type TaskCallsDependencies } from './task-calls';

/** The version of the request. The platform keeps reading every version that a published SDK writes. */
export const STRIPE_EGRESS_API_VERSION = '2026-12-30';

const PATH = '/v1/task/stripe/requests';

/** The platform waits 25 seconds for Stripe, so its answer still comes in time. The second number leaves room for the exchange of the token. */
export const STRIPE_CALL_LIMITS: TaskCallLimits = Object.freeze({ requestMs: 30_000, operationMs: 40_000 });

const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const TOO_MANY_REQUESTS = 429;

const REASON_OF_CODE: Readonly<Partial<Record<WaldeStripeCode, WaldeStripeErrorReason>>> = {
  walde_no_account: 'no-account',
  walde_not_active: 'not-active',
  walde_rate_limited: 'rate-limited',
};

type Operation =
  | { readonly operation: 'forward'; readonly payload: StripeRequest }
  | { readonly operation: 'account' };

/** The platform's refusal on its way out of the calls, which reject with an error. No task sees it. */
class RefusedByWalde extends WaldeSystemError {
  constructor(readonly refusal: StripeRefusal) {
    super(refusal.message, undefined);
  }
}

/** The Stripe account of the stage over HTTP. It sends each request once, because Stripe's client decides what is sent again. */
export class HttpStripeGateway implements IStripeGateway {
  constructor(private readonly dependencies: TaskCallsDependencies, private readonly invocation: StripeInvocation) {}

  async send(request: StripeRequest): Promise<StripeAnswer> {
    try {
      return stripeAnswerIn(await this.call({ operation: 'forward', payload: request }));
    } catch (error) {
      return stripeAnswerOfRefusal(refusalIn(error));
    }
  }

  async account(): Promise<WaldeStripeAccountDetails> {
    try {
      return accountIn(await this.call({ operation: 'account' }));
    } catch (error) {
      throw error instanceof RefusedByWalde ? errorOf(error.refusal) : error;
    }
  }

  private async call(operation: Operation): Promise<unknown> {
    const { now } = this.dependencies;
    const calls = new TaskCalls({ ...this.dependencies, limits: STRIPE_CALL_LIMITS }, new CallTime({ totalMs: STRIPE_CALL_LIMITS.operationMs, now }));
    return await calls.payloadOf({
      path: PATH,
      headers: { 'Walde-Task': this.invocation.task },
      body: { apiVersion: STRIPE_EGRESS_API_VERSION, ...operation },
      isRepeated: false,
      isBusy: () => false,
      failureOf: (reply) => new RefusedByWalde(refusalOf(reply)),
    });
  }
}

function stripeAnswerIn(payload: unknown): StripeAnswer {
  const { status, headers, body } = membersOf(payload);
  if (typeof status !== 'number' || typeof body !== 'string') {
    throw unreadable();
  }
  const texts = Object.entries(membersOf(headers)).filter((entry): entry is [string, string] => typeof entry[1] === 'string');
  return { status, headers: Object.fromEntries(texts), body };
}

function accountIn(payload: unknown): WaldeStripeAccountDetails {
  const { accountId, mode, publishableKey } = membersOf(payload);
  if (typeof accountId !== 'string' || typeof publishableKey !== 'string' || (mode !== 'test' && mode !== 'live')) {
    throw unreadable();
  }
  return { accountId, mode, publishableKey };
}

function unreadable(): RefusedByWalde {
  return new RefusedByWalde(noAnswer('its answer could not be read'));
}

function noAnswer(why: string): StripeRefusal {
  return { code: 'walde_no_answer', message: `Walde did not confirm the request to Stripe: ${why}. Whether Stripe did what was asked is unknown.` };
}

function refusalOf(reply: WaldeReply): StripeRefusal {
  if (reply.kind === 'unanswered') {
    return noAnswer(reply.why);
  }
  const { status, body } = reply;
  const { code, message } = membersOf(body.error);
  if (isWaldeStripeCode(code) && typeof message === 'string') {
    return { code, message };
  } else if (status === UNAUTHORIZED) {
    return { code: 'walde_not_identified', message: 'This task could not be identified. Push the site again.' };
  } else if (status === FORBIDDEN && typeof body.message === 'string') {
    return { code: 'walde_not_granted', message: body.message };
  } else if (status === TOO_MANY_REQUESTS) {
    // The gateway before the platform, which counts the calls of all sites together.
    return { code: 'walde_rate_limited', message: 'Walde has too many calls to Stripe at the moment.' };
  } else {
    return noAnswer(`it answered ${status}`);
  }
}

/** What went wrong before the request left is told as Stripe's client tells a lost connection, or as a key that nobody knows. */
function refusalIn(error: unknown): StripeRefusal {
  if (error instanceof RefusedByWalde) {
    return error.refusal;
  } else if (error instanceof WaldeConfigurationError) {
    return { code: 'walde_not_identified', message: error.message };
  } else if (error instanceof WaldeSystemError) {
    return { code: 'walde_no_answer', message: error.message };
  } else {
    throw error;
  }
}

function errorOf({ code, message }: StripeRefusal): WaldeError {
  const reason = REASON_OF_CODE[code];
  if (reason !== undefined) {
    return new WaldeStripeError(reason, message, { code });
  } else if (code === 'walde_not_granted') {
    return new WaldeStripeAccessError(message, { code, operation: 'stripeAccount().get' });
  } else if (code === 'walde_not_identified') {
    return new WaldeConfigurationError(message, { code });
  } else {
    return new WaldeSystemError(message, undefined, { code });
  }
}

function membersOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}
