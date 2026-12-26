import { z } from 'zod';

import { WaldeApi, WaldeEnv, WaldeInput, WaldeRuntime, WaldeStep, WaldeStore, WaldeTask, WaldeTrigger, invokeTask, simulateWorkflowStep } from '@/node';
import type { ApiTaskContext, TaskContext, TaskKind } from '@/sdk/domain/entities/task-context';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD } from '@/sdk/domain/entities/task-trigger';
import type { BaseTriggerSource, HttpApiTriggerSource, TaskInvocationEvent, WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';

/**
 * The parameter types of `WaldeTask`: what compiles, and what must not. This
 * file is type-checked (`npm run test:types`) and never executed.
 */

// --- The mandatory input schema -------------------------------------------------

// A concrete Task without an input schema does not compile.
// @ts-expect-error WaldeTask requires an inputSchema
class NoSchema extends WaldeTask<undefined, void> {
  readonly triggers: readonly WaldeTrigger<'http-api'>[] = [];

  async handler(): Promise<void> {}
}

// A Task without triggers compiles: it runs as a step of a workflow.
class NoTriggers extends WaldeTask<undefined, void> {
  readonly inputSchema = WaldeInput.none();

  async handler(): Promise<void> {}
}

// A schema whose output is another type than the Task declares does not compile.
class MismatchedSchema extends WaldeTask<string, void> {
  // @ts-expect-error the schema parses a number, the Task declares a string
  readonly inputSchema = z.number();

  readonly triggers: readonly WaldeTrigger<'http-api'>[] = [];

  async handler(_input: string): Promise<void> {}
}

// `WaldeInput.unknown()` on a Task with a narrowed input does not compile.
class UnknownAsNarrowed extends WaldeTask<{ orderId: string }, void> {
  // @ts-expect-error unknown is not { orderId: string }
  readonly inputSchema = WaldeInput.unknown();

  readonly triggers: readonly WaldeTrigger<'http-api'>[] = [];

  async handler(_input: { orderId: string }): Promise<void> {}
}

// A payload-less Task declares `WaldeInput.none()` and no type argument.
class Payloadless extends WaldeTask {
  readonly inputSchema = WaldeInput.none();
  // The production source union is closed over `http-api`, so a plain task
  // can declare no trigger the platform accepts today: an empty list is the
  // only well-typed declaration.
  readonly triggers: readonly WaldeTrigger<'http-api'>[] = [];

  async handler(): Promise<void> {}
}

// A typed payload Task supplies a matching schema.
interface OrderCreatedInput {
  orderId: string;
}

class Typed extends WaldeTask<OrderCreatedInput, { ok: boolean }> {
  readonly inputSchema = z.strictObject({ orderId: z.string() });
  readonly triggers: readonly WaldeTrigger<'http-api'>[] = [];

  async handler(input: OrderCreatedInput): Promise<{ ok: boolean }> {
    return { ok: input.orderId.length > 0 };
  }
}

// --- The output schema ------------------------------------------------------------

// What a step returns: the schema parses the output the Task declares.
class WithOutputSchema extends WaldeTask<OrderCreatedInput, { orderId: string }> {
  readonly inputSchema = z.strictObject({ orderId: z.string() });
  readonly outputSchema = z.object({ orderId: z.string() });

  async handler(input: OrderCreatedInput): Promise<{ orderId: string }> {
    return { orderId: input.orderId };
  }
}

class MismatchedOutputSchema extends WaldeTask<OrderCreatedInput, { orderId: string }> {
  readonly inputSchema = z.strictObject({ orderId: z.string() });
  // @ts-expect-error the schema parses a number, the Task returns a string
  readonly outputSchema = z.object({ orderId: z.number() });

  async handler(input: OrderCreatedInput): Promise<{ orderId: string }> {
    return { orderId: input.orderId };
  }
}

const step: WaldeStep<OrderCreatedInput, { orderId: string }> = WaldeStep.of(WithOutputSchema);

// @ts-expect-error a step declares what it returns: this Task has no outputSchema
const stepWithoutOutput = WaldeStep.of(Typed);

// @ts-expect-error the step takes an order, not a number
const stepOfAnotherInput: WaldeStep<{ orderId: number }, { orderId: string }> = WaldeStep.of(WithOutputSchema);

// --- WaldeApi seals kind and trigger --------------------------------------------

class ContactForm extends WaldeApi<{ email: string }, { received: boolean }> {
  readonly inputSchema = z.strictObject({ email: z.string() });

  // A subclass declares no trigger: the API seals it.
  async handler(input: { email: string }): Promise<{ received: boolean }> {
    return { received: input.email.length > 0 };
  }
}

class NotATask extends WaldeApi {
  readonly inputSchema = WaldeInput.none();
  // @ts-expect-error an API is of kind `api`, and cannot be redeclared a plain task
  readonly taskKind = 'task' as const;

  async handler(): Promise<void> {}
}

class HandWrittenTrigger extends WaldeApi {
  readonly inputSchema = WaldeInput.none();
  // @ts-expect-error an API's triggers are branded descriptors, never a hand-written kind
  readonly triggers = [{ kind: 'http-api' }];

  async handler(): Promise<void> {}
}

class WrongApiHandler extends WaldeApi<{ email: string }, void> {
  readonly inputSchema = z.strictObject({ email: z.string() });

  // @ts-expect-error an API's input is narrowed by the schema it declares
  async handler(input: number): Promise<void> {
    void input;
  }
}

// --- this.context is typed by the trigger source --------------------------------

class LeadsStore extends WaldeStore {
  static readonly partitionKey = 'id';
}

class TwoLevelApi extends ContactForm {
  readonly permissions = [LeadsStore.grant().read().write()];
  readonly environment = {
    CRM_BASE_URL: WaldeEnv.variable({ schema: z.string().url() }),
  };

  async handler(input: { email: string }): Promise<{ received: boolean }> {
    const context: ApiTaskContext = this.context;
    const sameContext: TaskContext<HttpApiTriggerSource> = this.context;
    const path: string = this.context.event.source.path;
    const method: string = this.context.event.source.method;
    const id: string = this.context.execution.id;
    const taskKind: TaskKind = this.context.execution.taskKind;
    // @ts-expect-error an API's context is the HTTP one, which has no schedule field
    const schedule: unknown = this.context.event.source.scheduleExpression;
    this.context.logger.info('accepted', { path });
    this.context.logger.warn('deprecated');
    // Stores are reached through the task's granted handler cloud, not the context.
    const saved = await this.cloud().store(LeadsStore).put({ id: 'a' }).resolve();
    const found = await this.cloud().store(LeadsStore).get({ id: 'a' }).resolve();
    const page = await this.cloud().store(LeadsStore).scan().limit(10).resolve();
    // @ts-expect-error the task context carries no store accessor: grant the store in `permissions` and use `this.cloud()`
    const noContextStore: unknown = this.context.cloud.store;
    const notified = await this.context.cloud.notification({ title: 't', body: 'b' }).to([]).push().resolve();
    const emitted = await this.context.cloud
      .event({ version: '2026-06-22', op: 'notification.admin', target: 'tenant:1', data: { title: 't', body: 'b' } })
      .emit()
      .resolve();
    // @ts-expect-error `this.env.NAME` is typed by the declaration: a URL is a string, not a number
    const wrongType: number = this.env.CRM_BASE_URL;
    void [context, sameContext, path, method, id, taskKind, schedule, saved, found, page, noContextStore, notified, emitted, wrongType];
    return { received: true };
  }
}

// A plain task parameterized over a test-only source narrows its context.
interface TestScheduleSource extends BaseTriggerSource<'test-schedule'> {
  readonly scheduledAt: string;
}
interface TestEventSource extends BaseTriggerSource<'test-event'> {
  readonly eventName: string;
}
type TestTriggerSource = TestScheduleSource | TestEventSource;

class OnTestTrigger extends WaldeTask<undefined, string, TestTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  // A trigger carries the payload it delivers under a required phantom
  // member: a source that declares no input, as these do, takes the task's
  // input, `undefined` here. The full rule is pinned in task-trigger.typecheck.ts.
  readonly triggers = [
    { [TRIGGER_BRAND]: true, kind: 'test-schedule', [TRIGGER_PAYLOAD]: undefined } satisfies WaldeTrigger<'test-schedule', undefined>,
    { [TRIGGER_BRAND]: true, kind: 'test-event', [TRIGGER_PAYLOAD]: undefined } satisfies WaldeTrigger<'test-event', undefined>,
  ];

  async handler(): Promise<string> {
    const event: TaskInvocationEvent<TestTriggerSource> = this.context.event;
    const source: TestTriggerSource = this.context.event.source;
    // The source is the union, so a member of one kind needs narrowing.
    // @ts-expect-error `scheduledAt` exists on the schedule source alone
    const scheduledAt: string = this.context.event.source.scheduledAt;
    const kind: 'test-schedule' | 'test-event' = this.context.event.source.kind;
    void [event, source, scheduledAt, kind];
    return 'done';
  }
}

class WrongTriggerKind extends WaldeTask<undefined, void, TestScheduleSource> {
  readonly inputSchema = WaldeInput.none();
  // @ts-expect-error a task's triggers must be of the kinds its source union declares
  readonly triggers = [{ [TRIGGER_BRAND]: true, kind: 'http-api' } satisfies WaldeTrigger<'http-api'>];

  async handler(): Promise<void> {}
}

// @ts-expect-error `this.context` is protected: a caller cannot read it
const outside: unknown = new Payloadless().context;

// @ts-expect-error a task without a handler does not compile
class NoHandler extends WaldeTask {
  readonly inputSchema = WaldeInput.none();
  readonly triggers: readonly WaldeTrigger<'http-api'>[] = [];
}

// --- The runtime ------------------------------------------------------------------

class WithRuntime extends WaldeTask {
  readonly runtime = WaldeRuntime.dedicated({ memory: 2048, timeout: '10m' });
  readonly inputSchema = WaldeInput.none();
  readonly triggers: readonly WaldeTrigger<'http-api'>[] = [];

  async handler(): Promise<void> {}
}

class ApiWithRuntime extends WaldeApi {
  readonly runtime = WaldeRuntime.dedicated({ memory: 1024 });
  readonly inputSchema = WaldeInput.none();

  async handler(): Promise<void> {}
}

// A member of another meaning under the same name does not compile.
class RuntimeOfItsOwn extends WaldeTask {
  // @ts-expect-error a runtime is a value of a WaldeRuntime factory
  readonly runtime = 'nodejs22.x';
  readonly inputSchema = WaldeInput.none();
  readonly triggers: readonly WaldeTrigger<'http-api'>[] = [];

  async handler(): Promise<void> {}
}

// @ts-expect-error a duration names its unit
const withoutUnit = WaldeRuntime.dedicated({ timeout: 600 });

// @ts-expect-error a duration has one unit
const twoUnits = WaldeRuntime.dedicated({ timeout: '1m 30s' });

const job = WaldeRuntime.job({ size: 'm1.large', timeout: '3d', disk: 50 });

// @ts-expect-error a job names its size
const jobWithoutSize = WaldeRuntime.job({});

// @ts-expect-error a size is one of the list
const jobOfUnknownSize = WaldeRuntime.job({ size: 'm1.small' });

// --- A task that only a step of a workflow runs ----------------------------------

class NotifyKitchen extends WaldeTask<OrderCreatedInput, { notified: boolean }, WorkflowStepTriggerSource> {
  readonly inputSchema = z.object({ orderId: z.string() });
  readonly outputSchema = z.object({ notified: z.boolean() });

  async handler(_input: OrderCreatedInput): Promise<{ notified: boolean }> {
    // The source is always a step, so its members need no check of the kind.
    const { kind, executionId, version, attempt, caseReference } = this.context.event.source;
    const fields: ['workflow-step', string, string, number, number] = [kind, executionId, version, attempt, caseReference];
    // @ts-expect-error a step has no request
    void this.context.event.source.method;
    const answer = await fetch(`https://kitchen.example/${fields[1]}`, { signal: this.context.signal });
    return { notified: answer.ok };
  }
}

class RequestOfAStep extends WaldeTask<OrderCreatedInput, void, WorkflowStepTriggerSource> {
  readonly inputSchema = z.object({ orderId: z.string() });
  // @ts-expect-error the task names a step as its only source, so no request starts it
  readonly triggers = [WaldeTrigger.httpApi()];

  async handler(): Promise<void> {}
}

// A task of any source narrows to the step by its kind.
class OfAnySource extends WaldeTask<OrderCreatedInput, { step: string }> {
  readonly inputSchema = z.object({ orderId: z.string() });
  readonly outputSchema = z.object({ step: z.string() });

  async handler(): Promise<{ step: string }> {
    const { source } = this.context.event;
    return { step: source.kind === 'workflow-step' ? source.step : '' };
  }
}

const asStep = invokeTask(new NotifyKitchen(), simulateWorkflowStep({ input: { orderId: 'o-1' }, step: 'notifyKitchen' }));
const postedByStep = simulateWorkflowStep({ input: { orderId: 'o-1' }, step: 'notifyKitchen' }).context.case.posts;
const anySourceAsStep = invokeTask(new OfAnySource(), simulateWorkflowStep({ input: { orderId: 'o-1' }, step: 'notifyKitchen' }));

void [
  NotifyKitchen,
  RequestOfAStep,
  OfAnySource,
  asStep,
  anySourceAsStep,
  postedByStep,
  job,
  jobWithoutSize,
  jobOfUnknownSize,
  WithRuntime,
  ApiWithRuntime,
  RuntimeOfItsOwn,
  withoutUnit,
  twoUnits,
  NoSchema,
  NoTriggers,
  MismatchedSchema,
  UnknownAsNarrowed,
  Payloadless,
  Typed,
  WithOutputSchema,
  MismatchedOutputSchema,
  step,
  stepWithoutOutput,
  stepOfAnotherInput,
  ContactForm,
  NotATask,
  HandWrittenTrigger,
  WrongApiHandler,
  TwoLevelApi,
  OnTestTrigger,
  WrongTriggerKind,
  outside,
  NoHandler,
];
