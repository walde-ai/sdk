import { stripeNotAvailable, stripeNotForAgents } from '@/sdk/domain/entities/stripe-not-available';
import { StripeRequestKeys } from '@/sdk/domain/entities/stripe/stripe-request-keys';
import type { RunningStripeInvocation } from '@/sdk/domain/interactors/stripe/send-stripe-request';
import { getActiveTaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import { getActiveToolContextProvider } from '@/sdk/domain/ports/out/tool-context-provider';

/** One for each context, because one process can run several invocations at once. */
const keysOfContexts = new WeakMap<object, StripeRequestKeys>();

/**
 * The invocation whose code calls Stripe right now. Whatever a queue, a
 * schedule or a workflow starts can run again by itself; an HTTP request
 * cannot. Several sites on one Stripe account receive the same event under
 * the same id, so the site is part of the work.
 */
export function runningStripeInvocation(readSiteId: () => string): RunningStripeInvocation {
  if (getActiveToolContextProvider().current() !== undefined) {
    throw stripeNotForAgents();
  }
  const context = getActiveTaskContextProvider().current();
  if (context === undefined) {
    throw stripeNotAvailable();
  }
  const { execution: { taskName: task }, event } = context;
  if (event.source.kind === 'http-api') {
    return { task, repeat: null };
  }
  const keys = keysOfContexts.get(context) ?? new StripeRequestKeys();
  keysOfContexts.set(context, keys);
  return { task, repeat: { work: JSON.stringify([readSiteId(), task, event.id]), keys } };
}
