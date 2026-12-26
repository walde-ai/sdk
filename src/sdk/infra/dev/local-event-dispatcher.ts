import type { LocalEventStart } from '@/sdk/domain/ports/out/local-engine';
import type { WaldeCloudEventEnvelope } from '@/sdk/domain/entities/walde-cloud-event';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import { triggerOutcomeDocumentOf } from '@/sdk/domain/entities/trigger-run';
import type { LocalEventDelivery } from '@/sdk/domain/entities/trigger-run';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import type { ILocalEventDispatcher, LocalEventDispatchInput } from '@/sdk/domain/ports/out/local-event-dispatcher';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { createTaskHandler } from '@/sdk/infra/lambda/walde-task-handler';
import type { RuntimeTaskInstance } from '@/sdk/infra/runtime/task-runtime';
import { DefaultInvocationAdapterRegistryFactory } from '@/sdk/infra/runtime/default-invocation-adapter-registry';
import type { DefaultTriggerSource } from '@/sdk/infra/runtime/default-invocation-adapter-registry';
import { LocalFileDeadLetterForwarder } from '@/sdk/infra/dev/local-file-dead-letter-forwarder';
import { buildLocalEventDeliveryRecord } from '@/sdk/infra/dev/local-trigger-record';
import { OutcomeRecordingAdapter } from '@/sdk/infra/dev/outcome-recording-adapter';
import { localTaskHost, withTaskTimeout } from '@/sdk/infra/dev/run-with-task-timeout';
import { describeEventDelivery } from '@/sdk/infra/dev/trigger-outcome-description';

/** A task the dev server loaded that declares an event trigger, with the triggers it subscribes under. */
export interface LocalEventSubscriber {
  readonly taskName: string;
  readonly taskConstructor: new () => RuntimeTaskInstance;
  /** The timeout of the task's runtime, which bounds each delivery. */
  readonly timeoutSeconds: number;
  /** The task's event triggers: the id of each, and the event name it subscribes to. */
  readonly eventTriggers: readonly LocalEventSubscriberTrigger[];
}

export interface LocalEventSubscriberTrigger {
  readonly id: string;
  readonly name: string;
}

/** The workflows that events start. */
export interface LocalEventWorkflows {
  readonly subscribedEvents: readonly string[];
  readonly deliver: (envelope: WaldeCloudEventEnvelope) => Promise<readonly LocalEventStart[]>;
}

/** What one publication did. */
export interface LocalEventPublication {
  readonly delivered: readonly LocalEventDelivery[];
  readonly started: readonly LocalEventStart[];
}

export interface LocalEventDispatcherParams {
  /** The tasks with an event trigger the dev server has loaded, read at each dispatch. */
  readonly subscribers: () => readonly LocalEventSubscriber[];
  /** The project's user pool classes, which the production caller gate verifies callers against. */
  readonly userPools: () => readonly WaldeUserPoolClass[];
  /** The directory the dead letters of local runs go to. */
  readonly deadLetterRoot: string;
  /** Absent for a server without workflows. */
  readonly workflows?: LocalEventWorkflows;
  /** The instant of a delivery; the real clock when omitted. */
  readonly now?: () => Date;
  /** A path as the developer reads it; the path itself when omitted. */
  readonly displayPath?: (targetPath: string) => string;
  /** Where the lines of a delivery are written; the console when omitted. */
  readonly log?: (line: string) => void;
}

/** The source an envelope names when it names none: outside any execution. */
const UNSPECIFIED_SOURCE = 'external';

/**
 * `LocalEventDispatcher`: the stand-in, under `walde dev`, for the site's
 * topic and the subscriptions of its tasks (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 3). The dev server
 * installs it before any task module loads; `ConsoleEventPublisher` hands
 * it every application event a handler publishes, and the event route
 * hands it what `walde event emit` posts.
 *
 * It delivers an envelope to every loaded task with an event trigger of
 * its name, in task name order, through the same path a queue uses: an SQS
 * record of the task's event queue, carrying the envelope, goes through
 * `createTaskHandler` over the production event adapter and
 * `LocalFileDeadLetterForwarder`, which appends a subscriber's refusal to
 * its dead-letter file. The runtime resolves the trigger by the event's
 * name, as it does for a delivered record, and the dispatcher names the
 * same trigger, the one the task declares under that name.
 *
 * A subscriber's outcome never fails the publisher and nothing is retried
 * locally: a run that fails, is refused, or cannot even be constructed is
 * answered as that subscriber's outcome and the next task is delivered to.
 */
export class LocalEventDispatcher implements ILocalEventDispatcher {
  private readonly now: () => Date;
  private readonly displayPath: (targetPath: string) => string;
  private readonly log: (line: string) => void;

  constructor(private readonly params: LocalEventDispatcherParams) {
    this.now = params.now ?? ((): Date => new Date());
    this.displayPath = params.displayPath ?? ((targetPath: string): string => targetPath);
    this.log = params.log ?? ((line: string): void => console.log(line));
  }

  async dispatch(input: LocalEventDispatchInput): Promise<readonly LocalEventDelivery[]> {
    return (await this.publish(input)).delivered;
  }

  /** Delivers the envelope to the tasks, and then to the workflows, that subscribe to its name. */
  async publish(input: LocalEventDispatchInput): Promise<LocalEventPublication> {
    const envelope = input.envelope;
    const subscribers = this.params.subscribers()
      .filter((subscriber) => subscriber.eventTriggers.some((trigger) => trigger.name === envelope.op))
      .sort((left, right) => (left.taskName < right.taskName ? -1 : left.taskName > right.taskName ? 1 : 0));
    const id = typeof envelope.id === 'string' ? `${envelope.id} ` : '';
    this.log(`[event] ${envelope.op} ${id}published by ${envelope.source ?? UNSPECIFIED_SOURCE}`);
    if (subscribers.length === 0 && this.params.workflows?.subscribedEvents.includes(envelope.op) !== true) {
      this.log(`[event] ${envelope.op} -> no task of this workspace subscribes to it`);
      return { delivered: [], started: [] };
    }
    const deliveries: LocalEventDelivery[] = [];
    for (const subscriber of subscribers) {
      deliveries.push(await this.deliver(subscriber, envelope));
    }
    return { delivered: deliveries, started: (await this.params.workflows?.deliver(envelope)) ?? [] };
  }

  /** One delivery: the record of the task's event queue through the task handler, and the document of its outcome. */
  private async deliver(subscriber: LocalEventSubscriber, envelope: WaldeCloudEventEnvelope): Promise<LocalEventDelivery> {
    const trigger = subscriber.eventTriggers.find((candidate) => candidate.name === envelope.op);
    if (trigger === undefined) {
      throw new Error(`The task "${subscriber.taskName}" subscribes to no event "${envelope.op}".`);
    }
    const forwarder = new LocalFileDeadLetterForwarder(this.params.deadLetterRoot);
    let outcome: TaskExecutionOutcome<unknown> | undefined;
    try {
      const adapters = new DefaultInvocationAdapterRegistryFactory().create({ deadLetterForwarder: forwarder });
      const recorded = new InvocationAdapterRegistry<DefaultTriggerSource, unknown, unknown>(
        adapters.all().map((adapter) => (adapter.triggerKind === 'event' ? new OutcomeRecordingAdapter(adapter, (captured) => { outcome = captured; }) : adapter)),
      );
      // A fresh instance per delivery, as a cold Lambda start is per invocation.
      const taskInstance = withTaskTimeout(new subscriber.taskConstructor(), { timeoutSeconds: subscriber.timeoutSeconds });
      const handler = createTaskHandler(taskInstance as WaldeTask<unknown, unknown, DefaultTriggerSource>, {
        taskName: subscriber.taskName,
        defaultTaskKind: 'task',
        userPools: this.params.userPools(),
        adapters: recorded,
      });
      await handler.handle(
        buildLocalEventDeliveryRecord({ taskName: subscriber.taskName, envelope, now: this.now() }),
        localTaskHost(subscriber),
      );
    } catch (error) {
      // The completion throws for an outcome Lambda would redeliver, and a
      // task that cannot even be built throws before one exists: nothing is
      // retried locally, so the second is the run's failure.
      if (outcome === undefined) {
        const failure = error instanceof Error ? error : new Error(String(error));
        outcome = { kind: 'failed', error: failure, message: failure.message, durationMs: 0 };
      }
    }
    if (outcome === undefined) {
      throw new Error('The event adapter completed a delivery without an outcome.');
    }
    const deadLetter = forwarder.lastWritten();
    const shownDeadLetter = deadLetter !== null ? this.displayPath(deadLetter) : undefined;
    const delivery: LocalEventDelivery = Object.freeze({
      task: subscriber.taskName,
      triggerId: trigger.id,
      outcome: triggerOutcomeDocumentOf(outcome),
      ...(shownDeadLetter !== undefined ? { deadLetter: shownDeadLetter } : {}),
    });
    this.log(`[event] ${envelope.op} -> ${subscriber.taskName}/${trigger.id} ${describeEventDelivery(delivery.outcome, shownDeadLetter)}`);
    return delivery;
  }
}
