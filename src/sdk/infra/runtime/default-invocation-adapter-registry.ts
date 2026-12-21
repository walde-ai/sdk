import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import type { HttpApiTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { IInvocationAdapter } from '@/sdk/domain/ports/in/invocation-adapter';
import type { IDeadLetterForwarder } from '@/sdk/domain/ports/out/dead-letter-forwarder';
import { SqsDeadLetterForwarder } from '@/sdk/infra/adapters/sqs-dead-letter-forwarder';
import { EventInvocationAdapter } from './event-invocation-adapter';
import { HttpApiInvocationAdapter } from './http-api-invocation-adapter';
import type { HttpApiInvocationAdapterOptions } from './http-api-invocation-adapter';
import type { QueuedAdapterSource } from './queued-invocation';
import { ScheduleInvocationAdapter } from './schedule-invocation-adapter';

/**
 * The sources the default registry serves: the HTTP request, a schedule
 * tick and an application event, the last two with the input still
 * unparsed, as their adapters decode it.
 */
export type DefaultTriggerSource = HttpApiTriggerSource | QueuedAdapterSource;

/** What the default registry builds its adapters with. */
export interface DefaultInvocationAdapterRegistryOptions {
  /**
   * Where a record the task will not run goes, for the schedule and event
   * triggers: the default forwards to the dead-letter queue through SQS; a
   * local dev server and the tests replace it.
   */
  readonly deadLetterForwarder?: IDeadLetterForwarder;
  /** What the HTTP adapter is given: only `walde dev` exposes error details. */
  readonly httpApi?: HttpApiInvocationAdapterOptions;
}

/**
 * The registry a deployed or locally served Task is routed through: the
 * HTTP adapter first, then the schedule and event adapters over the
 * dead-letter forwarder given. Each adapter recognizes its own transport by
 * the shape of the raw event, so their order only decides which is asked
 * first, and no two of them recognize the same event.
 */
export class DefaultInvocationAdapterRegistryFactory {
  create(options: DefaultInvocationAdapterRegistryOptions = {}): InvocationAdapterRegistry<DefaultTriggerSource, unknown, unknown> {
    const forwarder = options.deadLetterForwarder ?? new SqsDeadLetterForwarder();
    const adapters: readonly IInvocationAdapter<DefaultTriggerSource, unknown, unknown>[] = [
      new HttpApiInvocationAdapter(options.httpApi ?? {}),
      new ScheduleInvocationAdapter(forwarder),
      new EventInvocationAdapter(forwarder),
    ];
    return new InvocationAdapterRegistry<DefaultTriggerSource, unknown, unknown>(adapters);
  }
}
