import type { WaldeUserByEmail } from '@/sdk/domain/entities/auth/walde-user';
import type { CaseUser } from '@/sdk/domain/entities/case/walde-case';
import { WaldeTask } from '@/sdk/domain/entities/task';
import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import type { WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';

import { type SealedHandler, sealHandler } from './sealed-handler';

/** The one Walde user that a question is for: `WaldeUser.email(...)`, or a user from the state, in the form in which a case names its people. */
export type WaldeHumanRecipient = WaldeUserByEmail | Extract<CaseUser, { readonly scope: 'walde' }>;

/** What a human step asks, and whom. */
export interface WaldeHumanQuestion {
  readonly to: WaldeHumanRecipient;
  /** 1 to 800 characters, in Markdown. */
  readonly text: string;
}

/**
 * The part of a reply that fills a field of the output. `answer` is the key of
 * the choice, or what the person wrote. `files` is the list of the images and
 * documents they sent, each as `{ id, name, contentType }`, which are files of
 * the case by then.
 */
export type WaldeHumanReplyPart = 'answer' | 'files';

/**
 * The abstract base class of a step that asks one Walde user of the site's
 * tenant a question on WhatsApp and waits for the reply, for up to 30 days.
 * `ask` runs like the handler of a task and answers whom to ask and what;
 * Walde sends the message after it, and nothing runs until the person has
 * replied.
 *
 * `TOutput` is what `reply` makes of the reply. The platform checks it against
 * `outputSchema` without the project's code, so the schema must be one that
 * JSON Schema can say: no transform and no `Date`.
 *
 * Only a step of a workflow runs it (`WaldeStep.of`), so it has no triggers.
 * That step needs a timeout, which limits the wait for the reply; `runtime`
 * limits `ask`.
 */
export abstract class WaldeHumanStep<TInput, TOutput> extends WaldeTask<TInput, TOutput, WorkflowStepTriggerSource> {
  readonly taskKind = 'human' as const;

  /** What the workflow gets. A reply that does not fit is refused, and the person is asked again. */
  abstract readonly outputSchema: WaldeInputSchema<TOutput>;

  /** Where the person is asked. */
  abstract readonly channels: readonly ['whatsapp'];

  /** Two or three answers, shown as buttons: the value of each with its label. Without them the person answers in their own words. */
  readonly choices: Readonly<Record<string, string>> = {};

  /** What fills each field of the output. */
  abstract readonly reply: { readonly [K in keyof TOutput]-?: WaldeHumanReplyPart };

  /** Sealed: it calls `ask`. */
  declare readonly handler: SealedHandler<TInput, TOutput>;

  constructor() {
    super();
    sealHandler(this, async (input: TInput): Promise<WaldeHumanQuestion> => await this.ask(input));
  }

  /**
   * Answers whom to ask, and the text of the question. When it throws, the
   * attempt has failed, and the `retry` of the step decides whether a new one
   * begins.
   */
  abstract ask(input: TInput): Promise<WaldeHumanQuestion>;
}

/** The class of a concrete human step, which the platform creates without arguments. */
export type WaldeHumanStepClass = new () => WaldeHumanStep<unknown, unknown>;

/** Whether a value is a class that extends `WaldeHumanStep`. */
export function isWaldeHumanStepClass(value: unknown): value is WaldeHumanStepClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeHumanStep;
}
