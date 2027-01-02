import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeStripeAccount } from '@/sdk/domain/entities/grant/stripe-grant';
import { classifyStripeRequest } from '@/sdk/domain/entities/stripe/classify-stripe-request';
import { type StripeAnswer, type StripeRefusal, stripeAnswerOfRefusal, withoutRepeat } from '@/sdk/domain/entities/stripe/stripe-answer';
import { type StripeClientCall, readStripeClientCall } from '@/sdk/domain/entities/stripe/call-of-stripe-client';
import type { StripeRequest } from '@/sdk/domain/entities/stripe/stripe-request';
import { type StripeRequestKeys, isSafeToRepeat, needsKeyOfItsWork } from '@/sdk/domain/entities/stripe/stripe-request-keys';
import { WaldeUserError } from '@/sdk/domain/errors';
import type { IStripeGatewayFactory, StripeInvocation } from '@/sdk/domain/ports/out/stripe-gateway';

/** The invocation in progress. */
export interface RunningStripeInvocation extends StripeInvocation {
  /** Null when nothing runs the invocation a second time, as with a request to an API. */
  readonly repeat: {
    /** The same when the platform runs the same work again, and for no other work, also of another site. */
    readonly work: string;
    readonly keys: StripeRequestKeys;
  } | null;
}

export interface StripeOperationDependencies {
  readonly grants: WaldeGrantSet;
  readonly gateways: () => IStripeGatewayFactory;
  /** It throws outside an invocation. */
  readonly invocation: () => RunningStripeInvocation;
  /** A short text that stands for a longer one. */
  readonly digestOf: (text: string) => string;
}

/**
 * Sends a request of Stripe's client for a handler. It rejects for nothing
 * that a project can cause: the client would take an error for a lost
 * connection and send the request again, so each refusal is an answer.
 */
export class SendStripeRequest {
  constructor(private readonly dependencies: StripeOperationDependencies) {}

  async execute(call: StripeClientCall): Promise<StripeAnswer> {
    const reading = readStripeClientCall(call);
    if (reading.kind === 'refused') {
      return stripeAnswerOfRefusal({ code: 'walde_not_supported', message: reading.message });
    }
    const refusal = this.refusalOf(reading.request);
    if (refusal !== null) {
      return stripeAnswerOfRefusal(refusal);
    }
    try {
      return await this.send(reading.request);
    } catch (error) {
      // Such as a call from a test, a script, or a tool of an agent.
      if (error instanceof WaldeUserError) {
        return stripeAnswerOfRefusal({ code: 'walde_not_supported', message: error.message });
      }
      throw error;
    }
  }

  private async send(asked: StripeRequest): Promise<StripeAnswer> {
    const { gateways, invocation } = this.dependencies;
    const running = invocation();
    const request = this.withKeyOfItsWork(asked, running);
    const answer = await gateways().create({ task: running.task }).send(request);
    // By the key that came: a repeat without one gets another key here, so Stripe would do it a second time.
    return isSafeToRepeat(asked) ? answer : withoutRepeat(answer);
  }

  /** The platform checks the same again. Here it spares a call, and tells the author of the task at once. */
  private refusalOf(request: StripeRequest): StripeRefusal | null {
    const { grants } = this.dependencies;
    const wanted = classifyStripeRequest(request);
    if (wanted.kind === 'refused') {
      return wanted;
    }
    const { capability } = wanted;
    return grants.covers(WaldeStripeAccount, capability)
      ? null
      : { code: 'walde_not_granted', message: `The handler ${grants.handlerName} does not grant ${capability} on Stripe. Add WaldeStripe.grant().${capability}() to its readonly permissions.` };
  }

  private withKeyOfItsWork(request: StripeRequest, { repeat }: RunningStripeInvocation): StripeRequest {
    if (repeat === null || !needsKeyOfItsWork(request)) {
      return request;
    }
    const { method, path, query, body, idempotencyKey: clientKey } = request;
    const alike = this.dependencies.digestOf(JSON.stringify([repeat.work, method, path, query, body]));
    return { ...request, idempotencyKey: repeat.keys.keyOf({ clientKey, alike }) };
  }
}
