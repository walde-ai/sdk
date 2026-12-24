import { err, ok } from '@/std';
import type { Result } from '@/std';
import { feedChannelPath, feedGenerationAt } from '@/sdk/domain/entities/feed-address';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import { WaldeFeedPublishError, type WaldeFeedPublishErrorReason } from '@/sdk/domain/errors/walde-feed-publish-error';
import type { FeedPublication, IFeedPublisher } from '@/sdk/domain/ports/out/feed-publisher';
import type { FeedRequestSigner } from './feed-request-signer';

/** The longest wait before the second and the third attempt; each is drawn between zero and it. */
export const FEED_PUBLISH_RETRY_DELAYS_MS: readonly number[] = Object.freeze([100, 300]);
/** How long one attempt may take. */
export const FEED_PUBLISH_ATTEMPT_TIMEOUT_MS = 2_000;

const EVENT_PATH = '/event';

export interface AppSyncFeedPublisherDependencies {
  /** The host the site's messages are published to, or `undefined` for a site without one. */
  readonly host: string | undefined;
  readonly signer: FeedRequestSigner;
  readonly fetch: typeof globalThis.fetch;
  readonly now: () => Date;
  readonly random: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly logger: ITaskLogger;
}

/** What one attempt found: accepted, or a failure and whether another attempt may help. */
type AttemptOutcome =
  | { readonly kind: 'accepted' }
  | { readonly kind: 'failed'; readonly reason: WaldeFeedPublishErrorReason; readonly retry: boolean; readonly detail: string; readonly cause: Error | undefined };

function failed(reason: WaldeFeedPublishErrorReason, retry: boolean, detail: string, cause?: Error): AttemptOutcome {
  return { kind: 'failed', reason, retry, detail, cause };
}

/** The first refusal in the `failed` list of a 200 answer, which AppSync uses for an event it did not take. */
function refusedEvent(body: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const list = (parsed as { failed?: unknown } | null)?.failed;
  if (!Array.isArray(list) || list.length === 0) {
    return null;
  }
  const { code, message } = (list[0] ?? {}) as { code?: unknown; message?: unknown };
  return `${typeof code === 'string' ? code : 'refused'}${typeof message === 'string' ? `: ${message}` : ''}`;
}

/**
 * Publishes to the site's AppSync Event API over HTTP, signed with the
 * credentials of the task's role. It attempts three times in total and keeps
 * the message's id, so a listener recognizes a message that arrived twice.
 * The path is computed before each attempt, because the generation may
 * change between two.
 */
export class AppSyncFeedPublisher implements IFeedPublisher {
  constructor(private readonly dependencies: AppSyncFeedPublisherDependencies) {}

  async publish(publication: FeedPublication): Promise<Result<void, WaldeFeedPublishError>> {
    let attempts = 0;
    while (true) {
      const outcome = await this.attempt(publication);
      attempts += 1;
      if (outcome.kind === 'accepted') {
        return ok(undefined);
      }
      if (!outcome.retry || attempts > FEED_PUBLISH_RETRY_DELAYS_MS.length) {
        return err(this.report(publication, outcome, attempts));
      }
      await this.dependencies.sleep(this.dependencies.random() * FEED_PUBLISH_RETRY_DELAYS_MS[attempts - 1]);
    }
  }

  private async attempt(publication: FeedPublication): Promise<AttemptOutcome> {
    const { host, signer, now } = this.dependencies;
    if (host === undefined || host === '') {
      return failed('unavailable', false, 'WALDE_FEEDS_HOST is not set; the deploy sets it for a site with feeds');
    }
    const body = JSON.stringify({
      channel: feedChannelPath({ feed: publication.feed, generation: feedGenerationAt(now().getTime()), params: publication.params }),
      events: [JSON.stringify(publication.envelope)],
    });
    try {
      const headers = await signer.sign({ host, path: EVENT_PATH, body });
      const response = await this.dependencies.fetch(`https://${host}${EVENT_PATH}`, {
        method: 'POST',
        headers: { ...headers },
        body,
        signal: AbortSignal.timeout(FEED_PUBLISH_ATTEMPT_TIMEOUT_MS),
      });
      return this.read(response.status, await response.text());
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      return failed('unavailable', true, cause.message, cause);
    }
  }

  private read(status: number, body: string): AttemptOutcome {
    if (status >= 200 && status < 300) {
      const refusal = refusedEvent(body);
      return refusal === null ? { kind: 'accepted' } : failed('refused', false, refusal);
    }
    if (status === 403) {
      return failed('refused', false, 'HTTP 403');
    }
    if (status === 429) {
      return failed('throttled', true, 'HTTP 429');
    }
    // A 401 is a feed, and a 404 a site, that AppSync does not serve yet.
    return failed('unavailable', status === 401 || status === 404 || status >= 500, `HTTP ${status}`);
  }

  private report(publication: FeedPublication, outcome: Extract<AttemptOutcome, { kind: 'failed' }>, attempts: number): WaldeFeedPublishError {
    const { feed, envelope } = publication;
    this.dependencies.logger.warn('feed.publish.failed', { feed, reason: outcome.reason, attempts, messageId: envelope.id });
    return new WaldeFeedPublishError(
      outcome.reason,
      `The message to the feed "${feed}" was not accepted after ${attempts} ${attempts === 1 ? 'attempt' : 'attempts'}: ${outcome.detail}.`,
      outcome.cause,
      { feed, messageId: envelope.id, attempts },
    );
  }
}
