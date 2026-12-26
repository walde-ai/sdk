import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import type { DefaultTriggerSource } from '@/sdk/infra/runtime/default-invocation-adapter-registry';
import type { IInvocationAdapter } from '@/sdk/domain/ports/in/invocation-adapter';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';

/**
 * Wraps a queued adapter — a schedule or an event one — for the local
 * delivery paths of `walde dev`, and captures the outcome of the run on its
 * way to the adapter's completion. The production adapters forward a
 * refusal to the dead-letter queue and throw for an outcome Lambda would
 * retry, so without the capture a route or the dispatcher could not answer
 * the document of a run whose completion throws, as Lambda would want it
 * to. Everything else is the inner adapter's: its kind, what it recognizes
 * and what it decodes.
 */
export class OutcomeRecordingAdapter implements IInvocationAdapter<DefaultTriggerSource, unknown, unknown> {
  readonly triggerKind: 'schedule' | 'event';

  constructor(
    private readonly inner: IInvocationAdapter<DefaultTriggerSource, unknown, unknown>,
    private readonly onOutcome: (outcome: TaskExecutionOutcome<unknown>) => void,
  ) {
    if (inner.triggerKind !== 'schedule' && inner.triggerKind !== 'event') {
      throw new Error(`OutcomeRecordingAdapter wraps a queued adapter alone; "${String(inner.triggerKind)}" is not one.`);
    }
    this.triggerKind = inner.triggerKind;
  }

  canHandle(rawEvent: unknown): boolean {
    return this.inner.canHandle(rawEvent);
  }

  decode(rawEvent: unknown, host?: TaskHostContext): ReturnType<IInvocationAdapter<DefaultTriggerSource, unknown, unknown>['decode']> {
    return this.inner.decode(rawEvent, host);
  }

  async complete(params: Parameters<IInvocationAdapter<DefaultTriggerSource, unknown, unknown>['complete']>[0]): Promise<unknown> {
    this.onOutcome(params.outcome);
    return await this.inner.complete(params);
  }
}
