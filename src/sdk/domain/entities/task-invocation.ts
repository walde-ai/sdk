/**
 * The cause of one execution, keyed by the kind of trigger that produced it.
 * A source is plain read-only data: no transport wrapper (an API Gateway
 * event, a queue record) ever crosses into a Task.
 *
 * `TInput` is the input the source delivers. A source that names none (the
 * default, `never`) carries none: the handler's argument is the input alone.
 * A source that names one carries it as `input`, typed, so narrowing the
 * source narrows the input with it.
 */
export interface BaseTriggerSource<K extends string = string, TInput = never> {
  readonly kind: K;
  readonly input?: TInput;
}

/**
 * An execution caused by an HTTP request to the site's API Gateway. Every
 * member is a string; a member the event did not carry is the empty string.
 * It declares no input: the request body is the input, and the handler's
 * argument carries it.
 */
export interface HttpApiTriggerSource extends BaseTriggerSource<'http-api', never> {
  readonly method: string;
  readonly path: string;
  readonly requestId: string;
  readonly sourceIp: string;
  readonly userAgent: string;
}

/**
 * An execution caused by a tick of one of the Task's schedule triggers,
 * delivered through the Task's schedule queue. `triggerId` is the id of the
 * trigger that produced the tick (the message group of its queue),
 * `scheduledTime` the nominal instant the schedule named, and `delivery` how
 * many times SQS delivered the tick, 1 on the first.
 */
export interface ScheduleTriggerSource<TInput = never> extends BaseTriggerSource<'schedule', TInput> {
  readonly triggerId: string;
  /** The name of the Scheduler schedule that produced the tick. */
  readonly scheduleName: string;
  /** The tick's scheduled instant, ISO 8601. */
  readonly scheduledTime: string;
  readonly delivery: number;
  /** The static input the schedule carries, or `undefined` when it carries none. */
  readonly input: TInput;
}

/**
 * An execution caused by the publication of an event one of the Task's event
 * triggers subscribes to, delivered through the Task's event queue. The
 * runtime resolves the trigger by the event's name and names it in
 * `triggerId`; `eventId` is the publisher's id of the event, which a handler
 * keeps itself idempotent with.
 */
export interface EventTriggerSource<TInput = never> extends BaseTriggerSource<'event', TInput> {
  readonly triggerId: string;
  /** The event name. */
  readonly name: string;
  readonly eventId: string;
  /** The publication instant, ISO 8601. */
  readonly publishedAt: string;
  /** The publishing task's name, `cli`, or `external`. */
  readonly publisher: string;
  readonly delivery: number;
  /** The event's payload. */
  readonly input: TInput;
}

/**
 * The closed production union of trigger sources. A new trigger kind joins
 * here, beside its adapter and its reconciler.
 */
export type TaskTriggerSource = HttpApiTriggerSource | ScheduleTriggerSource | EventTriggerSource;

/**
 * Read-only cause metadata of one execution: what happened, when, and why.
 * It describes the inbound invocation and is distinct from the outbound
 * events a Task publishes through `IEventPublisher`.
 */
export interface TaskInvocationEvent<TSource extends BaseTriggerSource<string, unknown> = TaskTriggerSource> {
  readonly id: string;
  readonly occurredAt: string;
  readonly source: TSource;
}

/**
 * One complete, normalized execution request: the cause and the application
 * input. An adapter answers the transport-decoded `TaskInvocation<unknown,
 * TSource>`; the runtime hands the Task the schema-validated
 * `TaskInvocation<TInput, TSource>`.
 */
export interface TaskInvocation<TInput, TSource extends BaseTriggerSource<string, unknown> = TaskTriggerSource> {
  readonly event: TaskInvocationEvent<TSource>;
  readonly input: TInput;
}
