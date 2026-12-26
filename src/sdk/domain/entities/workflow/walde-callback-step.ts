import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import type { WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { completionTokenOf, type WaldeCompletionToken } from './completion-token';
import { type SealedHandler, sealHandler } from './sealed-handler';

/**
 * The abstract base class of a step that asks an outside system for
 * something and waits for its answer, for minutes or for months. `send` runs
 * like the handler of a task and passes the token on; then nothing runs until
 * the other system sends its answer with the token.
 *
 * `TOutput` is that answer. The platform checks it against `outputSchema`
 * without the project's code, so the schema must be one that JSON Schema can
 * say: no transform and no `Date`.
 *
 * Only a step of a workflow runs it (`WaldeStep.of`), so it has no triggers.
 * The timeout of its step limits the wait for the answer, and `runtime` limits
 * `send`.
 */
export abstract class WaldeCallbackStep<TInput, TOutput> extends WaldeTask<TInput, TOutput, WorkflowStepTriggerSource> {
  readonly taskKind = 'callback' as const;

  /** What the other system must send back. An answer that does not fit is refused, and the step goes on waiting. */
  abstract readonly outputSchema: WaldeInputSchema<TOutput>;

  /** Sealed: it calls `send` with the token of the attempt. */
  declare readonly handler: SealedHandler<TInput, TOutput>;

  constructor() {
    super();
    sealHandler(this, async (input: TInput): Promise<void> => {
      const token = completionTokenOf(this.context);
      if (token === null) {
        throw new WaldeConfigurationError(`${this.constructor.name} has no completion token. Run it as a step of a workflow, or in a test with simulateWorkflowStep.`);
      }
      await this.send(input, token);
    });
  }

  /**
   * Asks the other system, and gives it `token.callbackUrl` or `token.value`.
   * The wait begins when this returns. When it throws, the attempt has failed,
   * and the `retry` of the step decides whether a new one begins, with a token
   * of its own.
   */
  abstract send(input: TInput, token: WaldeCompletionToken): Promise<void>;
}

/** The class of a concrete callback step, which the platform creates without arguments. */
export type WaldeCallbackStepClass = new () => WaldeCallbackStep<unknown, unknown>;

/** Whether a value is a class that extends `WaldeCallbackStep`. */
export function isWaldeCallbackStepClass(value: unknown): value is WaldeCallbackStepClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeCallbackStep;
}
