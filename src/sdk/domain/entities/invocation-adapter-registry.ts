import type { IInvocationAdapter } from '@/sdk/domain/ports/in/invocation-adapter';
import type { BaseTriggerSource, TaskTriggerSource } from './task-invocation';

/**
 * The adapters a task runtime may route to, one per transport. The first
 * adapter that recognizes an event handles it, so two adapters of the same
 * trigger kind never belong to one registry.
 */
export class InvocationAdapterRegistry<
  TSource extends BaseTriggerSource<string, unknown> = TaskTriggerSource,
  TCompletion = unknown,
  TCompletionMeta = unknown,
> {
  private readonly adapters: readonly IInvocationAdapter<TSource, TCompletion, TCompletionMeta>[];

  constructor(adapters: readonly IInvocationAdapter<TSource, TCompletion, TCompletionMeta>[]) {
    this.adapters = Object.freeze([...adapters]);
  }

  /** Every adapter of the registry, in registration order. */
  all(): readonly IInvocationAdapter<TSource, TCompletion, TCompletionMeta>[] {
    return this.adapters;
  }

  /** The first adapter that recognizes `rawEvent`, or undefined when none does. */
  find(rawEvent: unknown): IInvocationAdapter<TSource, TCompletion, TCompletionMeta> | undefined {
    return this.adapters.find((adapter) => adapter.canHandle(rawEvent));
  }
}
