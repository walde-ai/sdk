import type { TriggerOutcomeDocument } from '@/sdk/domain/entities/trigger-run';

/**
 * The outcome of a local trigger run as the dev server's own log lines
 * state it. Two lines name a success differently — a trigger run says
 * `succeeded in 8 ms`, an event delivery `succeeded (8 ms)` — and say
 * every other outcome the same way: a rejection or a failure with its
 * message and, when one was written, the dead-letter file a refusal went
 * to, a misconfiguration with its reason, and every other kind by its
 * message.
 */
export function describeTriggerOutcome(outcome: TriggerOutcomeDocument, deadLetter: string | undefined): string {
  if (outcome.kind === 'succeeded') {
    return `succeeded in ${outcome.durationMs} ms`;
  }
  return describeNonSuccess(outcome, deadLetter);
}

/** The outcome of one event delivery, as the local event dispatcher's line states it. */
export function describeEventDelivery(outcome: TriggerOutcomeDocument, deadLetter: string | undefined): string {
  if (outcome.kind === 'succeeded') {
    return `succeeded (${outcome.durationMs} ms)`;
  }
  return describeNonSuccess(outcome, deadLetter);
}

function describeNonSuccess(outcome: Exclude<TriggerOutcomeDocument, { kind: 'succeeded' }>, deadLetter: string | undefined): string {
  if (outcome.kind === 'rejected' || outcome.kind === 'failed') {
    return `${outcome.kind}: ${outcome.message}${deadLetter !== undefined ? ` (saved to ${deadLetter})` : ''}`;
  }
  if (outcome.kind === 'misconfigured') {
    return `misconfigured (${outcome.reason}): ${outcome.message}`;
  }
  if (outcome.kind === 'unauthenticated' || outcome.kind === 'forbidden') {
    return `${outcome.kind}: ${outcome.message}`;
  }
  throw new Error(`Unknown trigger outcome kind: ${String((outcome as { kind?: unknown }).kind)}`);
}
