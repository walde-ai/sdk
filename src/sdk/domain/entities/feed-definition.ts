import { err, ok } from '@/std';
import type { Result } from '@/std';
import { WaldeFeedMessageError } from '@/sdk/domain/errors/walde-feed-message-error';
import type { WaldeAuthRule } from './auth-rule';
import { FEED_MAX_MESSAGE_BYTES, type WaldeFeedClass, type WaldeFeedInstance } from './feed';
import { canonicalFeedParams, feedParamsProblem, type FeedParams } from './feed-address';
import { formatIssueList, plainIssues } from './input-issues';
import type { WaldeInputSchema, WaldeInputSchemaResult } from './task-input';

/**
 * How a feed declares `authorize`: not at all, as `WaldeFeed.ANY_PARAMS`, or
 * as a method.
 */
export type FeedCheck = 'none' | 'any-params' | 'method';

export interface FeedDefinitionParams {
  readonly feedClass: WaldeFeedClass;
  readonly feed: WaldeFeedInstance;
  readonly name: string;
  readonly parameters: boolean;
  readonly check: FeedCheck;
}

/** A message ready to send: the value its schema answered, as a JSON object. */
export interface FeedMessage {
  readonly value: Readonly<Record<string, unknown>>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** What the schema answers. A schema that throws, as zod does for an asynchronous check, refuses the value. */
function safeParse(schema: WaldeInputSchema<unknown>, value: unknown): WaldeInputSchemaResult<unknown> {
  try {
    return schema.safeParse(value);
  } catch (error) {
    return { success: false, error: { issues: [{ path: [], message: error instanceof Error ? error.message : String(error) }] } };
  }
}

/**
 * `FeedDefinition`, the data a feed's declaration resolves to, built by the
 * `FeedDefinitionReader`: its class, one instance of it, its name, whether
 * it has parameters, and how it declares `authorize`. It holds the two rules
 * a publisher and the gate both apply: which parameters name a stream, and
 * what a message may be.
 */
export class FeedDefinition {
  public readonly feedClass: WaldeFeedClass;
  public readonly feed: WaldeFeedInstance;
  public readonly name: string;
  public readonly parameters: boolean;
  public readonly check: FeedCheck;

  constructor(params: FeedDefinitionParams) {
    this.feedClass = params.feedClass;
    this.feed = params.feed;
    this.name = params.name;
    this.parameters = params.parameters;
    this.check = params.check;
  }

  get auth(): WaldeAuthRule {
    return this.feed.auth;
  }

  /**
   * The parameters `value` names a stream with, or why it names none. A
   * value the schema would change is refused, because the page named the
   * stream by the value it wrote.
   */
  readParams(value: unknown): Result<FeedParams, WaldeFeedMessageError> {
    if (!this.parameters) {
      const none = value === undefined || (isPlainRecord(value) && canonicalFeedParams(value as FeedParams) === canonicalFeedParams({}));
      return none ? ok({}) : err(this.paramsError('it takes no parameters'));
    }
    const problem = feedParamsProblem(value);
    if (problem !== null) {
      return err(this.paramsError(problem));
    }
    const parsed = safeParse(this.feed.params, value);
    if (!parsed.success) {
      const issues = parsed.error?.issues ?? [];
      return err(this.paramsError(formatIssueList(issues), { issues: plainIssues(issues) }));
    }
    const given = value as FeedParams;
    if (feedParamsProblem(parsed.data) !== null || canonicalFeedParams(parsed.data as FeedParams) !== canonicalFeedParams(given)) {
      return err(this.paramsError('the schema changes them; a feed\'s params schema may hold no default and no transform, and every parameter passed must be declared'));
    }
    return ok(given);
  }

  /** The message to send for `value`: what its schema answers, as the JSON a page receives. */
  readMessage(value: unknown): Result<FeedMessage, WaldeFeedMessageError> {
    const parsed = safeParse(this.feed.message, value);
    if (!parsed.success) {
      const issues = parsed.error?.issues ?? [];
      return err(this.messageError('message-invalid', formatIssueList(issues), { issues: plainIssues(issues) }));
    }
    if (!isPlainRecord(parsed.data)) {
      return err(this.messageError('message-invalid', 'a message is a JSON object'));
    }
    let json: string;
    try {
      json = JSON.stringify(parsed.data);
    } catch (error) {
      return err(this.messageError('message-invalid', `it cannot be written as JSON: ${error instanceof Error ? error.message : String(error)}`));
    }
    const written: unknown = JSON.parse(json);
    if (!isPlainRecord(written)) {
      return err(this.messageError('message-invalid', 'a message is a JSON object'));
    }
    const bytes = new TextEncoder().encode(json).length;
    if (bytes > FEED_MAX_MESSAGE_BYTES) {
      return err(this.messageError('message-too-large', `it is ${bytes} bytes, over the ${FEED_MAX_MESSAGE_BYTES} a message may hold`, { bytes }));
    }
    return ok({ value: written });
  }

  private paramsError(detail: string, details: Record<string, unknown> = {}): WaldeFeedMessageError {
    return new WaldeFeedMessageError('params-invalid', `The feed "${this.name}" refused the parameters: ${detail}.`, { ...details, feed: this.name });
  }

  private messageError(reason: 'message-invalid' | 'message-too-large', detail: string, details: Record<string, unknown> = {}): WaldeFeedMessageError {
    return new WaldeFeedMessageError(reason, `The feed "${this.name}" refused the message: ${detail}.`, { ...details, feed: this.name });
  }
}
