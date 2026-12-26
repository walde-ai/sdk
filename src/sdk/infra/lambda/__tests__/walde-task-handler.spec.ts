import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { none, ok, some } from '@/std';

import { NotificationTarget } from '@/sdk/domain/entities/notification-target';
import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeStore } from '@/sdk/domain/entities/store';
import type { StoreAttributes, StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD, WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import type { WaldeTrigger as WaldeTriggerDescriptor } from '@/sdk/domain/entities/task-trigger';
import type { BaseTriggerSource, TaskInvocation, TaskInvocationEvent } from '@/sdk/domain/entities/task-invocation';
import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import type { WaldeRawRequest } from '@/sdk/domain/entities/raw-request';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { WaldeConfigurationError, WaldeForbiddenError } from '@/sdk/domain/errors';
import type { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import type { IStoreEngine, IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import type { IInvocationAdapter, InvocationDecodeResult } from '@/sdk/domain/ports/in/invocation-adapter';
import type { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors/walde-error';
import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';

import { setDefaultWaldeStoreEngineFactory } from '@/sdk/make-walde-cloud';

import { ApiCallerGate } from '../../runtime/api-caller-gate';
import { createTaskHandler, WaldeTaskHandler } from '../walde-task-handler';
import type { LambdaProxyResult } from '../../runtime/http-api-invocation-adapter';
import { tickEnvelope } from '../../runtime/__tests__/queued-fixtures';
import { RecordingDeadLetterForwarder, createTaskContext, invokeTask, RecordingTaskLogger } from '../../runtime/task-testing';
import type { RecordingTaskContext } from '../../runtime/task-testing';

/**
 * The two ways a Task is run outside a transport: `createTaskHandler`, the
 * wrapper a deployed bundle exports, and `invokeTask`, the direct run a test
 * uses with a hand-built context.
 */

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

class HealthApi extends WaldeApi<undefined, { status: string }> {
  readonly inputSchema = WaldeInput.none();

  async handler(): Promise<{ status: string }> {
    return { status: 'healthy' };
  }
}

describe('createTaskHandler', () => {
  it('wraps a Task in its Lambda handler, served over HTTP with the default registry', async () => {
    const handler = createTaskHandler(new HealthApi(), { taskName: 'health-api', defaultTaskKind: 'api', userPools: [] });

    expect(handler).toBeInstanceOf(WaldeTaskHandler);
    const result = (await handler.handle({ body: undefined, routeKey: 'GET /_walde/api/health-api' })) as LambdaProxyResult;

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual({ payload: { status: 'healthy' }, metadata: {} });
    expect(result.headers?.['Content-Type']).toBe('application/json');
  });

  it('writes the lifecycle to the standard output as one JSON line per step', async () => {
    await createTaskHandler(new HealthApi(), { taskName: 'health-api', defaultTaskKind: 'api', userPools: [] }).handle({ body: undefined });

    const lines = vi.mocked(console.log).mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
    expect(lines.map((line) => line.message)).toEqual(['Task invoked', 'Task succeeded']);
    expect(lines[0]).toMatchObject({ source: 'walde-task-lambda', taskName: 'health-api', taskKind: 'api', triggerKind: 'http-api' });
  });

  it('reads the kind of a class that declares none from the default the bundle was built with', async () => {
    class DuckTyped {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<{ ok: true }> {
        return { ok: true };
      }
    }

    const asApi = (await createTaskHandler(new DuckTyped(), { taskName: 'legacy', defaultTaskKind: 'api', userPools: [] }).handle({ body: undefined })) as LambdaProxyResult;
    // A plain task declares no triggers: the HTTP adapter decodes the event
    // and completes the unauthorized-trigger misconfiguration as 500.
    const asTask = (await createTaskHandler(new DuckTyped(), { taskName: 'plain', defaultTaskKind: 'task', userPools: [] }).handle({ body: undefined })) as LambdaProxyResult;

    expect(asApi.statusCode).toBe(200);
    expect(asTask.statusCode).toBe(500);
    expect(JSON.parse(asTask.body).metadata.error).toMatch(/^Task misconfigured \(error id invocation-[0-9a-f-]{36}\)$/);
    expect(JSON.parse(asTask.body).metadata.code).toBe('misconfigured');
    const lines = vi.mocked(console.log).mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
    expect(String(lines.find((line) => line.reason === 'unauthorized-trigger')?.errorMessage)).toContain('does not declare the trigger "http-api"');
  });

  // #1752: a deployed bundle never sets exposeErrorDetails; `walde dev` does.
  it('answers a handler error as Internal error with the error id, and with its message only when exposeErrorDetails is set', async () => {
    class Failing {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<never> {
        throw new Error('db connect failed: postgres://admin:hunter2@10.0.3.7:5432/prod');
      }
    }
    const event = { body: undefined, routeKey: 'GET /_walde/api/failing', requestContext: { requestId: 'req-9', http: { method: 'GET', path: '/_walde/api/failing' } } };

    const deployed = (await createTaskHandler(new Failing(), { taskName: 'failing', defaultTaskKind: 'api', userPools: [] }).handle(event)) as LambdaProxyResult;
    const local = (await createTaskHandler(new Failing(), { taskName: 'failing', defaultTaskKind: 'api', userPools: [], exposeErrorDetails: true }).handle(event)) as LambdaProxyResult;

    expect(deployed.statusCode).toBe(500);
    expect(deployed.body).not.toContain('hunter2');
    expect(JSON.parse(deployed.body)).toEqual({ payload: {}, metadata: { error: 'Internal error (error id req-9)', errorId: 'req-9', code: 'internal' } });
    expect(local.statusCode).toBe(500);
    expect(JSON.parse(local.body).metadata).toEqual({ error: 'db connect failed: postgres://admin:hunter2@10.0.3.7:5432/prod', errorId: 'req-9', code: 'internal' });
  });

  it('logs the failure as one line found by its error id alone, naming the task, the site, the tenant, the message and the stack', async () => {
    class Failing {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<never> {
        throw new Error('db connect failed');
      }
    }
    vi.stubEnv('WALDE_SITE_ID', 'site-1');
    vi.stubEnv('WALDE_TENANT_ID', 'tenant-1');
    try {
      const event = { body: undefined, requestContext: { requestId: 'req-10', http: { method: 'GET', path: '/_walde/api/failing' } } };
      await createTaskHandler(new Failing(), { taskName: 'failing', defaultTaskKind: 'api', userPools: [] }).handle(event);
    } finally {
      vi.unstubAllEnvs();
    }

    const lines = vi.mocked(console.log).mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
    const found = lines.filter((line) => line.errorId === 'req-10');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      message: 'Task failed',
      severity: 'ERROR',
      errorId: 'req-10',
      taskName: 'failing',
      siteId: 'site-1',
      tenantId: 'tenant-1',
      errorName: 'Error',
      errorMessage: 'db connect failed',
    });
    expect(String(found[0].errorStack)).toContain('db connect failed');
  });

  it('gives the handler the outbound surface of MakeWaldeCloud through this.context', async () => {
    class ReportsCloud extends WaldeApi<undefined, { chains: string[] }> {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<{ chains: string[] }> {
        const cloud = this.context.cloud;
        return { chains: [typeof (cloud as unknown as { store?: unknown }).store, typeof cloud.notification, typeof cloud.event] };
      }
    }

    const result = (await createTaskHandler(new ReportsCloud(), { taskName: 'reports-cloud', defaultTaskKind: 'api', userPools: [] }).handle({ body: undefined })) as LambdaProxyResult;

    // Stores are not on the context: a task grants them and reaches them through `this.cloud()`.
    expect(JSON.parse(result.body).payload).toEqual({ chains: ['undefined', 'function', 'function'] });
  });

  it('refuses an unknown default kind for a class that declares none, instead of assuming one', async () => {
    class DuckTyped {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<void> {}
    }

    await expect(
      createTaskHandler(new DuckTyped(), { taskName: 'odd', defaultTaskKind: 'worker' as never, userPools: [] }).handle({ body: undefined }),
    ).rejects.toThrow(/Unknown default task kind/);
  });
});

// ---------------------------------------------------------------------------
// The fakes a hand-built context runs over
// ---------------------------------------------------------------------------

class MemoryEngine implements IStoreEngine {
  readonly documents = new Map<string, StoreAttributes>();

  async put(key: StoreKey, attributes: StoreAttributes): Promise<Result<void, WaldeError>> {
    this.documents.set(key.value, attributes);
    return ok(undefined);
  }

  async get(key: StoreKey): Promise<Result<Option<StoreAttributes>, WaldeError>> {
    const found = this.documents.get(key.value);
    return ok(found === undefined ? none() : some(found));
  }

  async delete(key: StoreKey): Promise<Result<void, WaldeError>> {
    this.documents.delete(key.value);
    return ok(undefined);
  }

  async scan(): Promise<Result<{ items: StoreAttributes[]; nextCursor: string }, WaldeError>> {
    return ok({ items: [...this.documents.values()], nextCursor: '' });
  }
}

class MemoryEngineFactory implements IStoreEngineFactory {
  readonly engine = new MemoryEngine();

  async engineOf(_definition: StoreDefinition): Promise<Result<IStoreEngine, WaldeError>> {
    return ok(this.engine);
  }
}

class RecordingPublisher implements IEventPublisher {
  readonly published: string[] = [];

  async publish(event: WaldeCloudEvent): Promise<void> {
    this.published.push(event.envelope.op);
  }
}

class LeadsStore extends WaldeStore {}

const HTTP_SOURCE = { kind: 'http-api' as const, method: 'POST', path: '/_walde/api/capture-lead', requestId: 'req-9', sourceIp: '', userAgent: '' };

/** An API that logs through its context, then uses the outbound surface the documented way. */
class CaptureLead extends WaldeApi<undefined, { saved: boolean; executionId: string; event: { id: string; path: string } }> {
  readonly inputSchema = WaldeInput.none();
  readonly permissions = [LeadsStore.grant().write()];

  async handler(): Promise<{ saved: boolean; executionId: string; event: { id: string; path: string } }> {
    this.context.logger.info('capturing', { path: this.context.event.source.path });
    this.context.logger.error('nothing went wrong');
    const saved = await this.cloud().store(LeadsStore).put({ id: 'ada' }).resolve();
    await this.context.cloud.notification({ title: 'New lead', body: 'Ada' }).to([NotificationTarget.Admin]).push().resolve();
    return {
      saved: saved.isOk(),
      executionId: this.context.execution.id,
      event: { id: this.context.event.id, path: this.context.event.source.path },
    };
  }
}

describe('createTaskContext', () => {
  it('builds a frozen context around the trigger source given, with a recording logger', () => {
    const context = createTaskContext({ taskName: 'capture-lead', taskKind: 'api', source: HTTP_SOURCE, executionId: 'exec-1', occurredAt: '2026-12-14T00:00:00.000Z' });

    expect(Object.isFrozen(context)).toBe(true);
    expect(context.execution).toEqual({ id: 'exec-1', taskName: 'capture-lead', taskKind: 'api' });
    expect(context.event).toEqual({ id: 'exec-1', occurredAt: '2026-12-14T00:00:00.000Z', source: HTTP_SOURCE });
    expect(context.logger).toBeInstanceOf(RecordingTaskLogger);
    expect(Object.isFrozen(context.event)).toBe(true);
    expect(Object.isFrozen(context.event.source)).toBe(true);
  });

  it('names the execution test-execution and stamps the event with the moment of creation when neither is given', () => {
    const context = createTaskContext({ taskName: 'capture-lead', taskKind: 'api', source: HTTP_SOURCE });

    expect(context.execution.id).toBe('test-execution');
    expect(context.event.id).toBe('test-execution');
    expect(context.event.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('runs the publications through the publisher given, and carries no store accessor: stores are granted to the task', async () => {
    const publisher = new RecordingPublisher();
    const context = createTaskContext({ taskName: 'capture-lead', taskKind: 'api', source: HTTP_SOURCE, publisher });

    await context.cloud.notification({ title: 'New lead', body: 'Ada' }).to([NotificationTarget.Admin]).push().resolve();
    await context.cloud.event({ version: '2026-06-22', op: 'notification.admin', target: 'tenant:1', data: { title: 't', body: 'b' } }).emit().resolve();

    expect(publisher.published).toEqual(['notification.admin', 'notification.admin']);
    expect('store' in context.cloud).toBe(false);
  });
});

describe('RecordingTaskLogger', () => {
  it('records every line with its severity and fields, and reads them back by severity', () => {
    const logger = new RecordingTaskLogger();

    logger.debug('d', { a: 1 });
    logger.info('i');
    logger.warn('w');
    logger.error('e', { b: 2 });

    expect(logger.messages()).toEqual(['d', 'i', 'w', 'e']);
    expect(logger.messages('WARN')).toEqual(['w']);
    expect(logger.entries('ERROR')).toEqual([{ severity: 'ERROR', message: 'e', fields: { b: 2 } }]);
    expect(logger.entries()[0].fields).toEqual({ a: 1 });

    logger.clear();
    expect(logger.messages()).toEqual([]);
  });
});

describe('invokeTask', () => {
  function captureContext(): { context: RecordingTaskContext<typeof HTTP_SOURCE>; factory: MemoryEngineFactory; publisher: RecordingPublisher } {
    const factory = new MemoryEngineFactory();
    // A task reaches its granted stores through `this.cloud()`, which reads
    // the process-wide engine factory, as the deployed runtime does.
    setDefaultWaldeStoreEngineFactory(factory);
    const publisher = new RecordingPublisher();
    const context = createTaskContext({
      taskName: 'capture-lead',
      taskKind: 'api',
      source: HTTP_SOURCE,
      publisher,
    });
    return { context, factory, publisher };
  }

  it('runs the handler through the real runtime inside the context given: the logger and the cloud surface are the context\'s own, the store the task\'s grant', async () => {
    const { context, factory, publisher } = captureContext();

    const outcome = await invokeTask(new CaptureLead(), { context, input: undefined });

    expect(outcome).toMatchObject({
      kind: 'succeeded',
      output: {
        saved: true,
        executionId: 'test-execution',
        event: { id: 'test-execution', path: '/_walde/api/capture-lead' },
      },
    });
    expect(context.logger.messages()).toEqual(['Task invoked', 'capturing', 'nothing went wrong', 'Task succeeded']);
    expect(factory.engine.documents.size).toBe(1);
    expect(publisher.published).toEqual(['notification.admin']);
  });

  it('validates the input against the schema before the handler runs', async () => {
    class Guarded extends WaldeApi<{ email: string }, string> {
      readonly inputSchema = {
        safeParse(raw: unknown): { success: boolean; data?: { email: string }; error?: { issues: [{ path: string[]; message: string }] } } {
          return typeof raw === 'object' && raw !== null
            ? { success: true, data: raw as { email: string } }
            : { success: false, error: { issues: [{ path: ['email'], message: 'expected an object' }] } };
        },
      };

      async handler(input: { email: string }): Promise<string> {
        return input.email;
      }
    }
    const context = createTaskContext({ taskName: 'guarded', taskKind: 'api', source: HTTP_SOURCE });

    const refused = await invokeTask(new Guarded(), { context, input: 'not an object' });
    const accepted = await invokeTask(new Guarded(), { context, input: { email: 'ada@example.com' } });

    expect(refused).toMatchObject({ kind: 'rejected', reason: 'invalid-input', message: 'Invalid input: email (expected an object)' });
    expect(accepted).toMatchObject({ kind: 'succeeded', output: 'ada@example.com' });
    expect(context.logger.messages()).toEqual(['Task invoked', 'Task invocation rejected', 'Task invoked', 'Task succeeded']);
  });

  it('answers a handler failure as the failed outcome, carrying the error', async () => {
    class Throwing extends WaldeApi<undefined, never> {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<never> {
        throw new Error('boom');
      }
    }

    const outcome = await invokeTask(new Throwing(), { context: createTaskContext({ taskName: 'throwing', taskKind: 'api', source: HTTP_SOURCE }), input: undefined });

    expect(outcome).toMatchObject({ kind: 'failed', message: 'boom' });
    if (outcome.kind === 'failed') {
      expect(outcome.error).toBeInstanceOf(Error);
    }
  });

  it('refuses a Task that does not declare the kind of the context\'s source', async () => {
    class Scheduled extends WaldeTask<undefined, void> {
      readonly inputSchema = WaldeInput.none();
      readonly triggers: readonly WaldeTriggerDescriptor<'http-api'>[] = [];

      async handler(): Promise<void> {}
    }

    const outcome = await invokeTask(new Scheduled(), { context: createTaskContext({ taskName: 'scheduled', taskKind: 'task', source: HTTP_SOURCE }), input: undefined });

    expect(outcome).toMatchObject({ kind: 'misconfigured', reason: 'unauthorized-trigger' });
  });
});

// ---------------------------------------------------------------------------
// A Task of a test-only trigger kind, run through an isolated adapter
// registry: nothing of the production unions, allowlists or default registry
// changes, and no cast bridges the test kind to a production one.
// ---------------------------------------------------------------------------

interface WebhookSource extends BaseTriggerSource<'test-webhook'> {
  readonly event: string;
}

interface WebhookCompletionMeta {
  readonly delivery: string;
}

interface WebhookRawEvent {
  readonly kind: 'test-webhook';
  readonly event: string;
  readonly delivery: string;
  readonly payload?: unknown;
}

/** The completion of an asynchronous trigger: nothing on success, the error rethrown otherwise. */
class WebhookAdapter implements IInvocationAdapter<WebhookSource, undefined, WebhookCompletionMeta> {
  readonly triggerKind = 'test-webhook' as const;

  canHandle(rawEvent: unknown): boolean {
    return (rawEvent as WebhookRawEvent | null)?.kind === 'test-webhook';
  }

  decode(rawEvent: unknown): InvocationDecodeResult<WebhookSource, WebhookCompletionMeta> {
    const event = rawEvent as WebhookRawEvent;
    const invocationEvent: TaskInvocationEvent<WebhookSource> = {
      id: `hook-${event.delivery}`,
      occurredAt: '2026-12-14T00:00:00.000Z',
      source: { kind: 'test-webhook', event: event.event },
    };
    const invocation: TaskInvocation<unknown, WebhookSource> = { event: invocationEvent, input: event.payload };
    return { ok: true, invocation, completionMeta: { delivery: event.delivery } };
  }

  complete(params: { outcome: { kind: string; error?: Error } }): undefined {
    if (params.outcome.kind === 'succeeded') {
      return undefined;
    }
    throw params.outcome.error ?? new Error(params.outcome.kind);
  }
}

class OnWebhook extends WaldeTask<{ orderId: string }, string, WebhookSource> {
  readonly inputSchema = {
    safeParse(raw: unknown): { success: boolean; data?: { orderId: string }; error?: { issues: [{ path: string[]; message: string }] } } {
      return typeof raw === 'object' && raw !== null && typeof (raw as { orderId?: unknown }).orderId === 'string'
        ? { success: true, data: { orderId: (raw as { orderId: string }).orderId } }
        : { success: false, error: { issues: [{ path: ['orderId'], message: 'expected a string orderId' }] } };
    },
  };
  readonly triggers = [{ [TRIGGER_BRAND]: true, kind: 'test-webhook' } satisfies WaldeTriggerDescriptor<'test-webhook'>];

  async handler(input: { orderId: string }): Promise<string> {
    return `${this.context.event.source.event}:${input.orderId}:${this.context.execution.taskKind}`;
  }
}

class OnWebhookFailure extends WaldeTask<undefined, never, WebhookSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [{ [TRIGGER_BRAND]: true, kind: 'test-webhook' } satisfies WaldeTriggerDescriptor<'test-webhook'>];

  async handler(): Promise<never> {
    throw new Error('webhook handler failed');
  }
}

describe('invokeTask over an isolated test trigger', () => {
  it('runs a Task of a test-only trigger kind through the registry the test supplies', async () => {
    const context = createTaskContext({ taskName: 'on-webhook', taskKind: 'task', source: { kind: 'test-webhook', event: 'order.created' } });
    const adapters = new InvocationAdapterRegistry<WebhookSource>([new WebhookAdapter()]);

    const outcome = await invokeTask(new OnWebhook(), {
      context,
      input: undefined,
      adapters,
      rawEvent: { kind: 'test-webhook', event: 'order.created', delivery: 'd1', payload: { orderId: 'a-1' } },
    });

    expect(outcome).toMatchObject({ kind: 'succeeded', output: 'order.created:a-1:task' });
    expect(context.logger.messages()).toEqual(['Task invoked', 'Task succeeded']);
    expect(context.logger.entries()[0].fields).toMatchObject({ triggerSource: { kind: 'test-webhook', event: 'order.created' } });
  });

  it('propagates a failure and a refusal as outcomes the trigger\'s completion tells apart', async () => {
    const context = createTaskContext({ taskName: 'on-webhook-failure', taskKind: 'task', source: { kind: 'test-webhook', event: 'order.created' } });
    const adapters = new InvocationAdapterRegistry<WebhookSource>([new WebhookAdapter()]);
    const rawEvent: WebhookRawEvent = { kind: 'test-webhook', event: 'order.created', delivery: 'd2' };

    const failed = await invokeTask(new OnWebhookFailure(), { context, input: undefined, adapters, rawEvent });
    const refused = await invokeTask(new OnWebhook(), {
      context: createTaskContext({ taskName: 'on-webhook', taskKind: 'task', source: { kind: 'test-webhook', event: 'order.created' } }),
      input: undefined,
      adapters,
      rawEvent: { ...rawEvent, payload: { orderId: 7 } },
    });

    expect(failed).toMatchObject({ kind: 'failed', message: 'webhook handler failed' });
    expect(refused).toMatchObject({ kind: 'rejected', reason: 'invalid-input', message: 'Invalid input: orderId (expected a string orderId)' });
  });

  it('leaves the production default registry serving the HTTP trigger, then the schedule and event triggers of a Lambda and of a job, then a connector call and a step', async () => {
    const { DefaultInvocationAdapterRegistryFactory } = await import('../../runtime/default-invocation-adapter-registry');

    const registry = new DefaultInvocationAdapterRegistryFactory().create();

    expect(registry.all().map((adapter) => adapter.triggerKind)).toEqual(['http-api', 'schedule', 'event', 'schedule', 'event', 'connector-call', 'workflow-step']);
    expect(registry.find({ kind: 'test-webhook', event: 'x', delivery: 'd' })).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// An SQS event reaches the handler as Lambda delivers it: a batch of records
// from one of the task's execution queues (spec
// issues/2026-12-15-scheduled-event-triggers, part 1). The platform creates
// the mappings with a batch size of 1, so the handler unwraps the one record
// and refuses any other count.
// ---------------------------------------------------------------------------

/** An adapter that recognizes exactly one raw event by identity, and records its completion. */
class IdentityAdapter implements IInvocationAdapter<BaseTriggerSource<string, unknown>, string, Record<string, never>> {
  readonly triggerKind = 'test-identity' as const;
  readonly completed: Array<{ rawEventGot: unknown; outcomeKind: string; executionTaskName: string | undefined }> = [];

  constructor(private readonly rawEvent: unknown) {}

  canHandle(candidate: unknown): boolean {
    return candidate === this.rawEvent;
  }

  decode(rawEvent: unknown): InvocationDecodeResult<BaseTriggerSource<string, unknown>, Record<string, never>> {
    void rawEvent;
    return {
      ok: true,
      invocation: {
        event: Object.freeze({ id: 'exec-1', occurredAt: '2026-12-16T09:14:02.511Z', source: Object.freeze({ kind: 'test-identity' }) }),
        input: undefined,
      },
      completionMeta: {},
    };
  }

  complete(params: { outcome: { kind: string }; event: { id: string }; completionMeta: Record<string, never>; execution?: { taskName: string } }): string {
    this.completed.push({ rawEventGot: this.rawEvent, outcomeKind: params.outcome.kind, executionTaskName: params.execution?.taskName });
    return 'completed';
  }
}

class OnIdentity extends WaldeTask<undefined, void> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [{ [TRIGGER_BRAND]: true as const, kind: 'test-identity' as const, [TRIGGER_PAYLOAD]: undefined }];

  async handler(): Promise<void> {}
}

describe('WaldeTaskHandler.handle with an SQS event', () => {
  const record = (id: string): Record<string, unknown> => ({
    messageId: id,
    body: '{}',
    // A record of a FIFO queue names its message group: the trigger that produced the tick.
    attributes: { ApproximateReceiveCount: '1', MessageGroupId: 'nightly' },
    messageAttributes: {},
    eventSource: 'aws:sqs',
    eventSourceARN: 'arn:aws:sqs:eu-central-1:123456789012:k3v9q2m7xw1p0zr8t4yb-9a0b1c2d-schedules.fifo',
    awsRegion: 'eu-central-1',
  });

  function handlerOf(rawEvent: unknown): { handler: WaldeTaskHandler; adapter: IdentityAdapter } {
    const adapter = new IdentityAdapter(rawEvent);
    return { handler: createTaskHandler(new OnIdentity(), { taskName: 'on-identity', defaultTaskKind: 'task', userPools: [], adapters: new InvocationAdapterRegistry([adapter]) }), adapter };
  }

  it('unwraps the one record of an SQS event and hands the record, not the event, to the runtime', async () => {
    const only = record('msg-1');
    const { handler, adapter } = handlerOf(only);

    await expect(handler.handle({ Records: [only] })).resolves.toBe('completed');
    expect(adapter.completed[0]).toMatchObject({ outcomeKind: 'succeeded', executionTaskName: 'on-identity' });
  });

  it('throws a configuration error for a batch of more records, acknowledging none of them', async () => {
    const { handler, adapter } = handlerOf(record('msg-1'));

    await expect(handler.handle({ Records: [record('msg-1'), record('msg-2')] })).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(handler.handle({ Records: [record('msg-1'), record('msg-2')] })).rejects.toThrow(/2 records; the platform creates a task's event source mappings with a batch size of 1/);
    await expect(handler.handle({ Records: [] })).rejects.toBeInstanceOf(WaldeConfigurationError);
    expect(adapter.completed).toEqual([]);
  });

  it('leaves an event of another transport as it is', async () => {
    const http = { httpMethod: 'GET', requestContext: { http: {} } };
    const { handler } = handlerOf(http);

    await expect(handler.handle(http)).resolves.toBe('completed');
  });

  it('builds the default registry over the dead-letter forwarder given, so a record of an undeclared trigger is forwarded through it', async () => {
    const forwarder = new RecordingDeadLetterForwarder();
    const handler = createTaskHandler(new OnIdentity(), { taskName: 'on-identity', defaultTaskKind: 'task', userPools: [], deadLetterForwarder: forwarder });

    // The record came from a schedule queue, so the schedule adapter decodes it, the
    // HTTP adapter leaving it alone though it carries a body; the task declares no schedule trigger.
    const tick = record('msg-1');
    tick.body = tickEnvelope({ data: undefined });
    await expect(handler.handle({ Records: [tick] })).resolves.toBeUndefined();

    expect(forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'trigger-not-declared', taskName: 'on-identity', trigger: 'nightly', messageGroupId: 'nightly' })]);
  });
});

/** A Cloud API that takes the raw request, end to end (#2078). */
describe('createTaskHandler of a raw API', () => {
  class Hook extends WaldeApi<WaldeRawRequest, { bytes: number }> {
    readonly inputSchema = WaldeInput.rawRequest();

    async handler(request: WaldeRawRequest): Promise<{ bytes: number }> {
      const signature = request.header('X-Signature');
      if (!signature.isSome() || signature.value !== 'signature-good') {
        throw new WaldeForbiddenError('the signature is not valid.');
      }
      if (request.text() === 'explode') {
        throw new Error('the event is not understood');
      }
      return { bytes: request.body.byteLength };
    }
  }

  class UsersUserPool extends WaldeUserPool {
    static readonly default = true;
  }

  const send = async (task: WaldeApi<WaldeRawRequest, unknown>, body: string, signature: string, userPools: (typeof UsersUserPool)[] = []): Promise<LambdaProxyResult> =>
    (await createTaskHandler(task, { taskName: 'hook', defaultTaskKind: 'api', userPools }).handle({
      rawPath: '/hook',
      rawQueryString: 'token=query-secret',
      headers: { 'x-signature': signature },
      body,
      requestContext: { requestId: 'req-1', http: { method: 'POST', path: '/hook' } },
    })) as LambdaProxyResult;
  const written = (): string => vi.mocked(console.log).mock.calls.map((call) => String(call[0])).join('\n');

  it('gives the handler a body that is not JSON, and an empty one', async () => {
    expect(JSON.parse((await send(new Hook(), 'body-secret é\n', 'signature-good')).body)).toEqual({ payload: { bytes: 15 }, metadata: {} });
    expect(JSON.parse((await send(new Hook(), '', 'signature-good')).body).payload).toEqual({ bytes: 0 });
  });

  it('answers 403 for a refused signature and 500 for any other error, and logs no body, header or query string', async () => {
    const forged = await send(new Hook(), 'body-secret', 'signature-bad');
    expect(forged.statusCode).toBe(403);
    expect(JSON.parse(forged.body).metadata.error).toBe('Forbidden: the signature is not valid.');
    const failed = await send(new Hook(), 'explode', 'signature-good');
    expect(failed.statusCode).toBe(500);
    expect(JSON.parse(failed.body).metadata.error).toBe('Internal error (error id req-1)');

    expect(written()).toContain('Task invoked');
    for (const secret of ['body-secret', 'signature-bad', 'signature-good', 'query-secret']) {
      expect(written()).not.toContain(secret);
    }
  });

  it('leaves a JSON API beside it as it was', async () => {
    const answer = (await createTaskHandler(new HealthApi(), { taskName: 'health-api', defaultTaskKind: 'api', userPools: [] }).handle({ body: 'not json' })) as LambdaProxyResult;
    expect(answer.statusCode).toBe(400);
    expect(JSON.parse(answer.body).metadata.error).toBe('Invalid JSON body');
  });

  it('is misconfigured when its rule is for signed-in users, declared or by default', async () => {
    class Optional extends Hook {
      readonly auth = WaldeAuth.optional();
    }
    for (const task of [new Hook(), new Optional()]) {
      const answer = await send(task, 'body-secret', 'signature-good', [UsersUserPool]);
      expect(answer.statusCode).toBe(500);
      expect(JSON.parse(answer.body).metadata.code).toBe('misconfigured');
    }
    expect(await new ApiCallerGate([UsersUserPool]).admit({ rawEvent: {}, triggerKind: 'http-api', task: new Hook(), taskName: 'hook' })).toMatchObject({
      kind: 'refused',
      outcome: { kind: 'misconfigured', reason: 'invalid-auth', message: expect.stringContaining('its auth rule is for signed-in users') },
    });
    class Public extends Hook {
      readonly auth = WaldeAuth.public();
    }
    expect((await send(new Public(), 'x', 'signature-good', [UsersUserPool])).statusCode).toBe(200);
  });
});
