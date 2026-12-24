import { FEED_RENEWAL_WINDOW_SECONDS, feedGenerationEndMs } from '@/sdk/domain/entities/feed-address';

/** The earliest a stream renews before its generation ends. The gate admits the next generation thirty seconds earlier still. */
const RENEW_AT_MOST_BEFORE_END_MS = 120_000;
/** The latest a stream renews before its generation ends. */
const RENEW_AT_LEAST_BEFORE_END_MS = 30_000;
/** How long the subscription to a generation outlives it, for a message sent just before the end. */
const REMOVE_AFTER_END_MS = 30_000;

/**
 * When a stream moves from one generation to the next. Every instant is the
 * site's, never the local clock's, and every answer is a delay from `nowMs`.
 */
export class FeedRenewalSchedule {
  constructor(private readonly random: () => number) {}

  /** A random moment of the last two minutes of the generation, or no delay when that has passed. */
  renewalDelayMs(generation: number, nowMs: number): number {
    const beforeEnd = RENEW_AT_LEAST_BEFORE_END_MS + this.random() * (RENEW_AT_MOST_BEFORE_END_MS - RENEW_AT_LEAST_BEFORE_END_MS);
    return Math.max(0, feedGenerationEndMs(generation) - beforeEnd - nowMs);
  }

  /** Whether the gate already admits a subscription to a generation that follows the one in force. */
  isOpen(generation: number, nowMs: number): boolean {
    return feedGenerationEndMs(generation - 1) - nowMs <= FEED_RENEWAL_WINDOW_SECONDS * 1000;
  }

  /** How long the generation still lasts. */
  endDelayMs(generation: number, nowMs: number): number {
    return Math.max(0, feedGenerationEndMs(generation) - nowMs);
  }

  /** How long the subscription to the generation is still kept. */
  removalDelayMs(generation: number, nowMs: number): number {
    return Math.max(0, feedGenerationEndMs(generation) + REMOVE_AFTER_END_MS - nowMs);
  }
}
