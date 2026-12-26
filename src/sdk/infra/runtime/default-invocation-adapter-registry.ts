import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import type { ConnectorCallTriggerSource, HttpApiTriggerSource, WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { IInvocationAdapter } from '@/sdk/domain/ports/in/invocation-adapter';
import type { IDeadLetterForwarder } from '@/sdk/domain/ports/out/dead-letter-forwarder';
import type { IStepPayloadTransport } from '@/sdk/domain/ports/out/step-payload-transport';
import { HttpStepPayloadTransport } from '@/sdk/infra/adapters/http-step-payload-transport';
import { SqsDeadLetterForwarder } from '@/sdk/infra/adapters/sqs-dead-letter-forwarder';
import { ConnectorCallInvocationAdapter } from './connector-call-invocation-adapter';
import { EventInvocationAdapter } from './event-invocation-adapter';
import { HttpApiInvocationAdapter } from './http-api-invocation-adapter';
import type { HttpApiInvocationAdapterOptions } from './http-api-invocation-adapter';
import type { QueuedAdapterSource } from './queued-invocation';
import { ScheduleInvocationAdapter } from './schedule-invocation-adapter';
import { TriggeredRunInvocationAdapter } from './triggered-run-invocation-adapter';
import { WorkflowStepInvocationAdapter } from './workflow-step-invocation-adapter';

/**
 * The sources the default registry serves: the HTTP request, a schedule
 * tick and an application event, the last two with the input still
 * unparsed, as their adapters decode it, a call of a connector's tool, and
 * a step of a workflow.
 */
export type DefaultTriggerSource = HttpApiTriggerSource | QueuedAdapterSource | ConnectorCallTriggerSource | WorkflowStepTriggerSource;

/** What the default registry builds its adapters with. */
export interface DefaultInvocationAdapterRegistryOptions {
  /**
   * Where a record the task will not run goes, for the schedule and event
   * triggers: the default forwards to the dead-letter queue through SQS; a
   * local dev server and the tests replace it.
   */
  readonly deadLetterForwarder?: IDeadLetterForwarder;
  /** Moves the large payloads of a step; presigned URLs over HTTP when omitted. */
  readonly stepPayloads?: IStepPayloadTransport;
  /** The task the registry routes to, which a connector call must name. */
  readonly taskName?: string;
  /** What the HTTP adapter is given: only `walde dev` exposes error details. */
  readonly httpApi?: HttpApiInvocationAdapterOptions;
}

/**
 * The registry a deployed or locally served Task is routed through: the
 * HTTP adapter first, then the schedule and event adapters over the
 * dead-letter forwarder given, then the same two for a job in a container,
 * then the ones of a connector call and of a step. Each adapter recognizes its own transport by
 * the shape of the raw event, so their order only decides which is asked
 * first, and no two of them recognize the same event.
 */
export class DefaultInvocationAdapterRegistryFactory {
  create(options: DefaultInvocationAdapterRegistryOptions = {}): InvocationAdapterRegistry<DefaultTriggerSource, unknown, unknown> {
    const forwarder = options.deadLetterForwarder ?? new SqsDeadLetterForwarder();
    const schedules = new ScheduleInvocationAdapter(forwarder);
    const events = new EventInvocationAdapter(forwarder);
    const adapters: readonly IInvocationAdapter<DefaultTriggerSource, unknown, unknown>[] = [
      new HttpApiInvocationAdapter(options.httpApi ?? {}),
      schedules,
      events,
      new TriggeredRunInvocationAdapter(schedules),
      new TriggeredRunInvocationAdapter(events),
      new ConnectorCallInvocationAdapter(options.taskName),
      new WorkflowStepInvocationAdapter(options.stepPayloads ?? new HttpStepPayloadTransport({
        fetchImpl: fetch,
        pause: async (ms) => await new Promise((resolve) => setTimeout(resolve, ms)),
      })),
    ];
    return new InvocationAdapterRegistry<DefaultTriggerSource, unknown, unknown>(adapters);
  }
}
