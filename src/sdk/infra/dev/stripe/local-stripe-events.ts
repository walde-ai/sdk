import type { StripeAnswer } from '@/sdk/domain/entities/stripe/stripe-answer';
import type { WaldeStripeEvent } from '@/sdk/domain/entities/stripe-events';
import type { WaldeStripeEventType } from '@/sdk/domain/entities/walde-cloud-event';
import { type ListedStripeEvent, readListedStripeEvent, recordInJson, recordOf } from './read-stripe-json';
import type { StripeTestApi } from './stripe-test-api';

const PAUSE_MS = 2_000;
const PAGE = 100;

/** Stripe takes no more types in one request. */
const MAX_TYPES = 20;

/** An event can appear in the list a little after one that Stripe made later, so each reading goes back this far. */
const OVERLAP_SECONDS = 60;

const OK = 200;
const TOO_MANY_REQUESTS = 429;
const SERVER_ERROR = 500;

export interface LocalStripeEventsDependencies {
  readonly api: Pick<StripeTestApi, 'read'>;
  /** The types that a task waits for. */
  readonly types: readonly WaldeStripeEventType[];
  readonly siteId: string;
  /** Runs the tasks of an event, and rejects for no failure of theirs. */
  readonly deliver: (event: WaldeStripeEvent) => Promise<void>;
  readonly print: (line: string) => void;
  /** It ends early when the signal says so, and rejects for nothing. */
  readonly pause: (ms: number, signal: AbortSignal) => Promise<void>;
}

type Reading =
  | { readonly kind: 'events'; readonly events: readonly ListedStripeEvent[] }
  /** Stripe was not reached, or has too much to do. */
  | { readonly kind: 'later' }
  | { readonly kind: 'refused'; readonly why: string };

/**
 * The events of the test account, read from Stripe's list every two seconds.
 * Stripe can call no address of a developer's machine, so nothing arrives by
 * itself. Each event that Stripe made after the start is delivered once.
 */
export class LocalStripeEvents {
  private readonly stopping = new AbortController();
  /** The events of the overlap that were delivered, with their second. */
  private readonly delivered = new Map<string, number>();
  private isWaiting = false;

  constructor(private readonly dependencies: LocalStripeEventsDependencies) {}

  /** @param since the second from which events are new, by Stripe's clock */
  async follow(since: number): Promise<void> {
    const { deliver, pause, print } = this.dependencies;
    const { signal } = this.stopping;
    let from = since;
    while (!signal.aborted) {
      const reading = await this.read(from);
      if (reading.kind === 'refused') {
        print(`Stripe: no task hears of an event, because Stripe refuses its list of events: ${reading.why}`);
        return;
      }
      this.tellOfWaiting(reading.kind === 'later');
      const events = reading.kind === 'events' ? reading.events : [];
      for (const { created, event } of events) {
        if (signal.aborted) {
          return;
        }
        if (!this.delivered.has(event.id)) {
          this.delivered.set(event.id, created);
          await deliver(event);
        }
      }
      from = Math.max(from, ...events.map(({ created }) => created - OVERLAP_SECONDS));
      this.forgetBefore(from);
      await pause(PAUSE_MS, signal);
    }
  }

  stop(): void {
    this.stopping.abort();
  }

  /** All events from a second on, the oldest first. */
  private async read(from: number): Promise<Reading> {
    const { api, siteId, types } = this.dependencies;
    const events: ListedStripeEvent[] = [];
    let after: string | null = null;
    do {
      const query = new URLSearchParams({ 'created[gte]': String(from), limit: String(PAGE), ...(after === null ? {} : { starting_after: after }) });
      if (types.length <= MAX_TYPES) {
        types.forEach((type) => query.append('types[]', type));
      }
      const answer = await api.read({ path: '/v1/events', query: query.toString() });
      if (answer === null || answer.status === TOO_MANY_REQUESTS || answer.status >= SERVER_ERROR) {
        return { kind: 'later' };
      } else if (answer.status !== OK) {
        return { kind: 'refused', why: messageIn(answer) };
      }
      const { data, has_more: hasMore } = recordInJson(answer.body);
      const page: readonly unknown[] = Array.isArray(data) ? data : [];
      events.push(...page.map((value) => readListedStripeEvent(value, siteId)).filter((event): event is ListedStripeEvent => event !== null));
      const { id } = recordOf(page[page.length - 1]);
      after = hasMore === true && typeof id === 'string' ? id : null;
    } while (after !== null);
    return { kind: 'events', events: events.filter(({ event }) => types.includes(event.type)).reverse() };
  }

  /** Once when it begins and once when it is over, and not every two seconds. */
  private tellOfWaiting(isWaiting: boolean): void {
    if (isWaiting !== this.isWaiting) {
      this.dependencies.print(isWaiting ? 'Stripe: no answer. walde dev goes on asking for events.' : 'Stripe: answers again.');
    }
    this.isWaiting = isWaiting;
  }

  private forgetBefore(second: number): void {
    for (const [id, created] of this.delivered) {
      if (created < second) {
        this.delivered.delete(id);
      }
    }
  }
}

/** The sentence of Stripe's error, which names the permission that a restricted key lacks. */
export function messageIn({ status, body }: StripeAnswer): string {
  const { message } = recordOf(recordInJson(body).error);
  return typeof message === 'string' ? message : `it answered ${status}`;
}
