/**
 * The cause of one execution, keyed by the kind of trigger that produced it.
 * A source is plain read-only data: no transport wrapper (an API Gateway
 * event, a schedule tick) ever crosses into a Task.
 */
export interface BaseTriggerSource<K extends string = string> {
  readonly kind: K;
}

/**
 * An execution caused by an HTTP request to the site's API Gateway. Every
 * member is a string; a member the event did not carry is the empty string.
 */
export interface HttpApiTriggerSource extends BaseTriggerSource<'http-api'> {
  readonly method: string;
  readonly path: string;
  readonly requestId: string;
  readonly sourceIp: string;
  readonly userAgent: string;
}

/**
 * The closed production union of trigger sources. A new trigger kind joins
 * here, beside its adapter and its reconciler.
 */
export type TaskTriggerSource = HttpApiTriggerSource;

/**
 * Read-only cause metadata of one execution: what happened, when, and why.
 * It describes the inbound invocation and is distinct from the outbound
 * events a Task publishes through `IEventPublisher`.
 */
export interface TaskInvocationEvent<TSource extends BaseTriggerSource<string> = TaskTriggerSource> {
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
export interface TaskInvocation<TInput, TSource extends BaseTriggerSource<string> = TaskTriggerSource> {
  readonly event: TaskInvocationEvent<TSource>;
  readonly input: TInput;
}
