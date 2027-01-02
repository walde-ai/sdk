import type { WaldeStripeEvent } from '@/sdk/domain/entities/stripe-events';
import { STRIPE_EVENT_TYPES, type WaldeStripeEventType } from '@/sdk/domain/entities/walde-cloud-event';

/** An object of Stripe's JSON; an empty one for anything else. */
export function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function recordInJson(text: string): Readonly<Record<string, unknown>> {
  try {
    return recordOf(JSON.parse(text));
  } catch {
    return {};
  }
}

/** One event of Stripe's list, with the second in which Stripe made it. */
export interface ListedStripeEvent {
  readonly created: number;
  readonly event: WaldeStripeEvent;
}

/** The event as the platform hands it to a task, or null for one that no task can subscribe to. */
export function readListedStripeEvent(value: unknown, siteId: string): ListedStripeEvent | null {
  const { id, type, created, livemode, data } = recordOf(value);
  const object = recordOf(recordOf(data).object);
  const { id: objectId, object: objectType } = object;
  if (typeof id !== 'string' || !isStripeEventType(type) || typeof created !== 'number' || livemode !== false || typeof objectId !== 'string' || typeof objectType !== 'string') {
    return null;
  }
  const metadata = Object.fromEntries(Object.entries(recordOf(object.metadata)).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  return { created, event: { id, type, createdAt: new Date(created * 1_000).toISOString(), mode: 'test', site: siteId, objectId, objectType, metadata } };
}

function isStripeEventType(type: unknown): type is WaldeStripeEventType {
  return (STRIPE_EVENT_TYPES as readonly unknown[]).includes(type);
}
