import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { WaldeConfigurationError, WaldeForbiddenError, WaldeValidationError } from '@/sdk/domain/errors';
import { WaldeApi } from '@/sdk/domain/entities/api';
import type { TaskContext, TaskExecution, ITaskLogger, ITaskCloud, TaskSite } from '@/sdk/domain/entities/task-context';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import type { WaldeInputIssue, WaldeInputSchemaResult } from '@/sdk/domain/entities/task-input';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD, WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import type { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import type { BaseTriggerSource, TaskInvocation, TaskInvocationEvent } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import { InvocationAdapterRegistry } from '@/sdk/domain/entities/invocation-adapter-registry';
import type { IInvocationAdapter, InvocationCompletionParams, InvocationDecodeResult } from '@/sdk/domain/ports/in/invocation-adapter';
import { OPEN_TASK_CALLER_GATE } from '@/sdk/domain/ports/out/task-caller-gate';
import type { ITaskCallerGate } from '@/sdk/domain/ports/out/task-caller-gate';
import { WaldeEnv } from '@/sdk/domain/entities/environment';
import { getActiveConfigurationSource, setActiveConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';
import { LocalConfigurationSource } from '@/sdk/infra/adapters/local-configuration-source';

import { HttpApiInvocationAdapter } from '../http-api-invocation-adapter';
import type { LambdaProxyResult } from '../http-api-invocation-adapter';
import { nodeTaskCaseFactory } from '../case/node-task-case-factory';
import { JsonTaskLogger } from '../json-task-logger';
import { nodeDeclaredEnvironmentProvider } from '../node-declared-environment-provider';
import { nodeTaskContextProvider } from '../node-task-context-provider';
import { TaskRuntime } from '../task-runtime';
import type { RuntimeTaskInstance, TaskRuntimeDependencies } from '../task-runtime';
import {
  RecordingDeadLetterForwarder,
  createQueuedInvocationAdapters,
  createTaskContext,
  handleTask,
  invokeTask,
} from '../task-testing';
import type { RecordingTaskLogger } from '../task-testing';
import { WorkflowStepInvocationAdapter } from '../workflow-step-invocation-adapter';
import { EVENT_QUEUE_ARN, SCHEDULE_QUEUE_ARN, STEM, eventEnvelope, eventRecord, scheduleRecord, tickEnvelope } from './queued-fixtures';
import { LAMBDA_HOST, RecordingStepPayloads, STEP_EVENT_ID, stepInvocation } from './workflow-step-fixtures';

/**
 * The task runtime, end to end over the HTTP adapter: the six steps of one
 * execution, the outcome each refusal answers, the context a handler reads,
 * and the isolation of overlapping invocations.
 */

const ISSUE_NAME: WaldeInputIssue = { path: ['name'], message: 'expected an object with a name' };

/** A structural schema in the shape a zod schema satisfies: an object with a string `name`, or a refusal naming the field. */
const NAME_SCHEMA = {
  safeParse(raw: unknown): WaldeInputSchemaResult<{ name: string }> {
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw) && typeof (raw as { name?: unknown }).name === 'string') {
      return { success: true, data: { name: (raw as { name: string }).name } };
    }
    return { success: false, error: { issues: [ISSUE_NAME] } };
  },
};

interface EchoOutput {
  name: string;
  execution: TaskExecution;
  path: string;
  method: string;
}

/** An API that reports what its handler saw of the invocation. */
class EchoApi extends WaldeApi<{ name: string }, EchoOutput> {
  readonly inputSchema = NAME_SCHEMA;

  async handler(input: { name: string }): Promise<EchoOutput> {
    const context = this.context;
    context.logger.info('echoing', { name: input.name });
    return {
      name: input.name,
      execution: context.execution,
      path: context.event.source.path,
      method: context.event.source.method,
    };
  }

  readContextOutsideAnInvocation(): TaskContext<never> {
    return this.context as TaskContext<never>;
  }
}

interface Harness {
  runtime: TaskRuntime<unknown, unknown>;
  lines: string[];
  logs: () => Record<string, unknown>[];
  messages: () => string[];
}

function httpEvent(body?: string, requestId = 'req-1', path = '/_walde/api/echo-api'): Record<string, unknown> {
  return {
    body,
    rawPath: path,
    routeKey: `${body === undefined ? 'GET' : 'POST'} ${path}`,
    headers: { 'x-request': requestId },
    requestContext: { requestId, http: { method: body === undefined ? 'GET' : 'POST', path, sourceIp: '203.0.113.7', userAgent: 'walde-sdk/1' } },
  };
}

function harnessOf(
  task: RuntimeTaskInstance,
  overrides: Partial<TaskRuntimeDependencies<any>> & { taskName?: string; defaultTaskKind?: 'task' | 'api' } = {},
): Harness {
  const lines: string[] = [];
  const runtime = new TaskRuntime(
    task,
    {
      adapters: overrides.adapters ?? new InvocationAdapterRegistry([new HttpApiInvocationAdapter()]),
      contextProvider: overrides.contextProvider ?? nodeTaskContextProvider,
      callerGate: overrides.callerGate ?? OPEN_TASK_CALLER_GATE,
      loggerFactory: overrides.loggerFactory ?? ((binding) => new JsonTaskLogger(binding, (line) => lines.push(line))),
      cloudFactory: overrides.cloudFactory ?? ((): ITaskCloud => ({}) as ITaskCloud),
      siteFactory: overrides.siteFactory ?? ((): TaskSite => ({ url: 'https://shop.example.com' })),
      caseFactory: overrides.caseFactory ?? nodeTaskCaseFactory,
    },
    { taskName: overrides.taskName ?? 'echo-api', defaultTaskKind: overrides.defaultTaskKind ?? 'api' },
  );
  return {
    runtime,
    lines,
    logs: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
    messages: () => lines.map((line) => (JSON.parse(line) as { message: string }).message),
  };
}

function envelopeOf(result: LambdaProxyResult): { payload: unknown; metadata: Record<string, unknown> } {
  return JSON.parse(result.body) as { payload: unknown; metadata: Record<string, unknown> };
}

describe('TaskRuntime and the environment a Task declares', () => {
  const schema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw }) };

  it('binds the names the running Task declares, apart for two overlapping executions, and nothing outside one', async () => {
    const seen: Record<string, string[]> = {};
    let arrived = 0;
    let release: () => void = () => undefined;
    const bothInside = new Promise<void>((resolve) => { release = resolve; });
    const taskDeclaring = (name: string, environment?: unknown): RuntimeTaskInstance => ({
      inputSchema: schema,
      environment,
      handler: async () => {
        arrived += 1;
        if (arrived === 2) {
          release();
        }
        await bothInside;
        seen[name] = [...nodeDeclaredEnvironmentProvider.current()!.declaredNames];
      },
    }) as unknown as RuntimeTaskInstance;

    await Promise.all([
      harnessOf(taskDeclaring('one', { API_URL: WaldeEnv.variable(), API_TOKEN: WaldeEnv.secret() })).runtime.execute(httpEvent()),
      harnessOf(taskDeclaring('none')).runtime.execute(httpEvent()),
    ]);

    expect(seen).toEqual({ one: ['API_URL', 'API_TOKEN'], none: [] });
    expect(nodeDeclaredEnvironmentProvider.current()).toBeUndefined();
  });
});

describe('TaskRuntime over the HTTP adapter', () => {
  it('runs the handler inside a bound context and answers the outcome of a success', async () => {
    const task = new EchoApi();
    const h = harnessOf(task);

    const outcome = await h.runtime.execute(httpEvent('{"name":"Walde"}'));

    expect(outcome.kind).toBe('succeeded');
    if (outcome.kind !== 'succeeded') {
      return;
    }
    expect(outcome.output).toEqual({
      name: 'Walde',
      execution: { id: 'req-1', taskName: 'echo-api', taskKind: 'api' },
      path: '/_walde/api/echo-api',
      method: 'POST',
    });
    expect(typeof outcome.durationMs).toBe('number');
    expect(h.messages()).toEqual(['Task invoked', 'echoing', 'Task succeeded']);
    expect(h.logs()[0]).toMatchObject({
      executionId: 'req-1',
      taskName: 'echo-api',
      taskKind: 'api',
      triggerKind: 'http-api',
      source: 'walde-task-lambda',
      triggerSource: { kind: 'http-api', method: 'POST', path: '/_walde/api/echo-api', sourceIp: '203.0.113.7' },
    });
    expect(h.logs()[1]).toMatchObject({ message: 'echoing', name: 'Walde' });
  });

  it('binds the context for the invocation alone: reading it before and after throws, naming the task', async () => {
    const task = new EchoApi();
    const h = harnessOf(task);

    expect(() => task.readContextOutsideAnInvocation()).toThrow(WaldeConfigurationError);
    expect(() => task.readContextOutsideAnInvocation()).toThrow(/EchoApi/);
    expect(() => task.readContextOutsideAnInvocation()).toThrow(/this\.context/);

    await h.runtime.execute(httpEvent('{"name":"Walde"}'));

    expect(() => task.readContextOutsideAnInvocation()).toThrow(WaldeConfigurationError);
  });

  it('completes a success through the adapter as the 200 envelope the frontend client expects', async () => {
    const h = harnessOf(new EchoApi());

    const response = (await h.runtime.handle(httpEvent('{"name":"Walde"}'))) as LambdaProxyResult;

    expect(response.statusCode).toBe(200);
    expect(response.headers?.['Content-Type']).toBe('application/json');
    expect(envelopeOf(response).payload).toMatchObject({ name: 'Walde' });
    expect(envelopeOf(response).metadata).toEqual({});
  });

  it('refuses an input the schema refuses before the handler runs, with the formatted issues', async () => {
    const handler = vi.fn(async () => ({ never: true }));
    class Guarded extends WaldeApi<{ name: string }, { never: boolean }> {
      readonly inputSchema = NAME_SCHEMA;

      async handler(): Promise<{ never: boolean }> {
        return await handler();
      }
    }
    const h = harnessOf(new Guarded());

    const outcome = await h.runtime.execute(httpEvent('{"nope":1}'));

    expect(outcome).toEqual({
      kind: 'rejected',
      reason: 'invalid-input',
      message: 'Invalid input: name (expected an object with a name)',
      issues: [ISSUE_NAME],
    });
    expect(handler).not.toHaveBeenCalled();
    expect(h.messages()).toEqual(['Task invoked', 'Task invocation rejected']);
  });

  it('refuses a payload on a Task that declares WaldeInput.none(), and passes undefined through', async () => {
    const seen: unknown[] = [];
    class Health extends WaldeApi<undefined, { ok: true }> {
      readonly inputSchema = WaldeInput.none();

      async handler(input: undefined): Promise<{ ok: true }> {
        seen.push(input);
        return { ok: true };
      }
    }
    const h = harnessOf(new Health(), { taskName: 'health' });

    const refused = await h.runtime.execute(httpEvent('{"status":"healthy"}'));
    const accepted = await h.runtime.execute(httpEvent(undefined));

    expect(refused).toEqual({
      kind: 'rejected',
      reason: 'invalid-input',
      message: 'Invalid input: input (Expected no input (undefined))',
      issues: [{ path: [], message: 'Expected no input (undefined)' }],
    });
    expect(accepted.kind).toBe('succeeded');
    expect(seen).toEqual([undefined]);
  });

  it('hands WaldeInput.unknown() to the handler unvalidated, whatever the value', async () => {
    const seen: unknown[] = [];
    class Anything extends WaldeApi<unknown, void> {
      readonly inputSchema = WaldeInput.unknown();

      async handler(input: unknown): Promise<void> {
        seen.push(input);
      }
    }
    const h = harnessOf(new Anything(), { taskName: 'anything' });

    for (const body of ['null', '[1,2]', '"text"', '{"a":{"b":1}}']) {
      const outcome = await h.runtime.execute(httpEvent(body));
      expect(outcome.kind).toBe('succeeded');
    }
    const absent = await h.runtime.execute(httpEvent(undefined));
    expect(absent.kind).toBe('succeeded');

    expect(seen).toEqual([null, [1, 2], 'text', { a: { b: 1 } }, undefined]);
  });

  it('refuses a malformed body as a rejected outcome without binding a context', async () => {
    const h = harnessOf(new EchoApi());

    const outcome = await h.runtime.execute(httpEvent('not-json'));

    expect(outcome).toEqual({ kind: 'rejected', reason: 'malformed-payload', message: 'Invalid JSON body', issues: [] });
    expect(h.messages()).toEqual(['Task invocation rejected']);
    const response = (await h.runtime.handle(httpEvent('not-json'))) as LambdaProxyResult;
    expect(response.statusCode).toBe(400);
    expect(envelopeOf(response)).toEqual({ payload: {}, metadata: { error: 'Invalid JSON body' } });
  });

  it('answers a misconfiguration when the instance declares no input schema, worded for an API and for a task', async () => {
    class SchemaLess {
      async handler(): Promise<{ service: string }> {
        return { service: 'never reached' };
      }
    }
    // The same missing schema on a task of kind `task` that does declare the
    // HTTP trigger, so the authorization passes and the schema is what refuses.
    class SchemaLessTask {
      readonly taskKind = 'task' as const;
      readonly triggers = [WaldeTrigger.httpApi()];

      async handler(): Promise<void> {}
    }
    const api = harnessOf(new SchemaLess(), { taskName: 'SchemaLess', defaultTaskKind: 'api' });
    const task = harnessOf(new SchemaLessTask(), { taskName: 'Digest', defaultTaskKind: 'task' });

    const apiOutcome = await api.runtime.execute(httpEvent(undefined));
    const taskOutcome = await task.runtime.execute(httpEvent(undefined));

    expect(apiOutcome).toMatchObject({ kind: 'misconfigured', reason: 'missing-input-schema', message: 'Cloud API handler SchemaLess is misconfigured: an input schema is required.' });
    expect(taskOutcome).toMatchObject({ kind: 'misconfigured', reason: 'missing-input-schema', message: 'Task Digest is misconfigured: an input schema is required.' });
    expect(api.messages()).toEqual(['Task invoked', 'Task misconfigured']);
    const response = (await api.runtime.handle(httpEvent(undefined))) as LambdaProxyResult;
    expect(response.statusCode).toBe(500);
    // The caller reads a generic answer; the task's name stays in the log.
    expect(envelopeOf(response).metadata).toEqual({ error: 'Task misconfigured (error id req-1)', errorId: 'req-1', code: 'misconfigured' });
    expect(api.logs()[1]).toMatchObject({ reason: 'missing-input-schema', errorId: 'req-1', executionId: 'req-1' });
    expect(String(api.logs()[1].errorMessage)).toContain('SchemaLess');
  });

  it('answers a misconfiguration when a declared entry has no value, before the handler runs', async () => {
    const handler = vi.fn(async () => ({ ok: true as const }));
    class NeedsToken extends WaldeApi<undefined, { ok: true }> {
      readonly inputSchema = WaldeInput.none();
      readonly environment = { API_TOKEN: WaldeEnv.secret().optional() };

      async handler(): Promise<{ ok: true }> {
        return await handler();
      }
    }
    class NeedsRequired extends NeedsToken {
      readonly environment = { API_TOKEN: WaldeEnv.variable() };
    }
    const optional = harnessOf(new NeedsToken(), { taskName: 'needs-token' });
    const required = harnessOf(new NeedsRequired(), { taskName: 'needs-required' });

    // A configuration source that holds no value at all, and reads no process
    // environment: an optional secret resolves to none, a required variable
    // refuses the invocation.
    const previousSource = getActiveConfigurationSource();
    setActiveConfigurationSource(new LocalConfigurationSource({ entries: new Map(), localFilePath: 'dev/cloud/.env.local', envProvider: () => ({}) }));
    let optionalOutcome: TaskExecutionOutcome<unknown>;
    let requiredOutcome: TaskExecutionOutcome<unknown>;
    let requiredResponse: LambdaProxyResult;
    try {
      optionalOutcome = await optional.runtime.execute(httpEvent(undefined));
      requiredOutcome = await required.runtime.execute(httpEvent(undefined));
      requiredResponse = (await required.runtime.handle(httpEvent(undefined))) as LambdaProxyResult;
    } finally {
      setActiveConfigurationSource(previousSource);
    }

    expect(optionalOutcome.kind).toBe('succeeded');
    expect(requiredOutcome).toMatchObject({ kind: 'misconfigured', reason: 'invalid-environment' });
    if (requiredOutcome.kind === 'misconfigured') {
      expect(requiredOutcome.error).toBeInstanceOf(WaldeConfigurationError);
      expect(requiredOutcome.message).toContain('API_TOKEN');
    }
    expect(handler).toHaveBeenCalledTimes(1);
    expect(required.messages().slice(0, 2)).toEqual(['Task invoked', 'Task misconfigured']);
    // #1942: the caller reads the code misconfigured, never the entry's name.
    expect(requiredResponse.statusCode).toBe(500);
    expect(envelopeOf(requiredResponse).metadata).toEqual({ error: 'Task misconfigured (error id req-1)', errorId: 'req-1', code: 'misconfigured' });
    expect(requiredResponse.body).not.toContain('API_TOKEN');
  });

  it('answers a failure when the handler throws, with the error and the message', async () => {
    class Throwing extends WaldeApi<undefined, never> {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<never> {
        throw new Error('boom');
      }
    }
    const h = harnessOf(new Throwing(), { taskName: 'throwing' });

    const outcome = await h.runtime.execute(httpEvent(undefined));

    expect(outcome.kind).toBe('failed');
    if (outcome.kind !== 'failed') {
      return;
    }
    expect(outcome.error).toBeInstanceOf(Error);
    expect(outcome.message).toBe('boom');
    expect(typeof outcome.durationMs).toBe('number');
    expect(h.messages()).toEqual(['Task invoked', 'Task failed']);
    expect(h.logs()[1]).toMatchObject({ errorName: 'Error', errorMessage: 'boom' });
    const response = (await h.runtime.handle(httpEvent(undefined))) as LambdaProxyResult;
    expect(response.statusCode).toBe(500);
    expect(envelopeOf(response)).toEqual({ payload: {}, metadata: { error: 'Internal error (error id req-1)', errorId: 'req-1', code: 'internal' } });
  });

  // #1752: the message of a thrown error reached anonymous callers verbatim.
  it('keeps the message of a handler error out of the response and in the log line found by its error id', async () => {
    const secret = 'db connect failed: postgres://admin:hunter2@10.0.3.7:5432/prod';
    class Leaky extends WaldeApi<undefined, never> {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<never> {
        throw new Error(secret);
      }
    }
    const h = harnessOf(new Leaky(), { taskName: 'leaky' });

    const response = (await h.runtime.handle(httpEvent(undefined, 'req-leak'))) as LambdaProxyResult;

    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('hunter2');
    expect(envelopeOf(response).metadata).toEqual({ error: 'Internal error (error id req-leak)', errorId: 'req-leak', code: 'internal' });
    const failure = h.logs().find((line) => line.errorId === 'req-leak');
    expect(failure).toMatchObject({ message: 'Task failed', severity: 'ERROR', errorId: 'req-leak', executionId: 'req-leak', taskName: 'leaky', errorName: 'Error', errorMessage: secret });
    expect(String(failure?.errorStack)).toContain(secret);
  });

  it('turns an error a handler throws that is not an Error into one', async () => {
    class ThrowsString extends WaldeApi<undefined, never> {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<never> {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'a string';
      }
    }

    const outcome = await harnessOf(new ThrowsString(), { taskName: 'throws-string' }).runtime.execute(httpEvent(undefined));

    expect(outcome).toMatchObject({ kind: 'failed', error: expect.any(Error), message: 'a string' });
  });

  it('refuses a trigger the Task does not declare, even when an adapter recognizes the event', async () => {
    class Triggerless {
      readonly taskKind = 'task' as const;
      readonly triggers: readonly WaldeTrigger<string>[] = [];
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<void> {}
    }
    const h = harnessOf(new Triggerless(), { taskName: 'triggerless', defaultTaskKind: 'task' });

    const outcome = await h.runtime.execute(httpEvent(undefined));

    expect(outcome).toMatchObject({ kind: 'misconfigured', reason: 'unauthorized-trigger' });
    if (outcome.kind === 'misconfigured') {
      expect(outcome.message).toContain('"http-api"');
    }
    expect(h.messages()).toEqual(['Task misconfigured']);
    expect(h.logs()[0]).toMatchObject({ reason: 'unauthorized-trigger', triggerKind: 'http-api' });
  });

  it('defaults an instance that declares no triggers to the HTTP trigger when it is an API', async () => {
    class DuckTypedApi {
      readonly taskKind = 'api' as const;
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<{ ok: true }> {
        return { ok: true };
      }
    }
    class DuckTypedTask {
      readonly taskKind = 'task' as const;
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<void> {}
    }

    expect((await harnessOf(new DuckTypedApi(), { taskName: 'duck-api' }).runtime.execute(httpEvent(undefined))).kind).toBe('succeeded');
    expect((await harnessOf(new DuckTypedTask(), { taskName: 'duck-task' }).runtime.execute(httpEvent(undefined))).kind).toBe('misconfigured');
  });

  it('answers an unmatched invocation when no adapter recognizes the event, and throws it through handle', async () => {
    const h = harnessOf(new EchoApi());

    const outcome = await h.runtime.execute({ something: 'else' });

    expect(outcome).toMatchObject({ kind: 'misconfigured', reason: 'unmatched-invocation' });
    if (outcome.kind === 'misconfigured') {
      expect(outcome.error).toBeInstanceOf(WaldeConfigurationError);
      expect(outcome.message).toContain('echo-api');
    }
    expect(h.messages()).toEqual(['Task misconfigured']);
    await expect(h.runtime.handle({ something: 'else' })).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(h.runtime.handle({ something: 'else' })).rejects.toThrow(/no trigger adapter recognizes/);
  });

  it('asks the caller gate before decoding the input, and answers its refusal without running the handler', async () => {
    let ran = false;
    class Guarded extends WaldeApi<{ name: string }, string> {
      readonly inputSchema = WaldeInput.none() as never;

      async handler(): Promise<string> {
        ran = true;
        return 'ran';
      }
    }
    const seen: string[] = [];
    const refusing: ITaskCallerGate = {
      admit: async (input) => {
        seen.push(`${input.taskName}:${input.triggerKind}`);
        return { kind: 'refused', logFields: { authOutcome: 'unauthenticated:no-token' }, outcome: { kind: 'unauthenticated', message: 'Unauthorized' } };
      },
    };
    const h = harnessOf(new Guarded(), { taskName: 'guarded', callerGate: refusing });

    // A body that is not JSON would be a 400, but the refusal comes first.
    const outcome = await h.runtime.execute(httpEvent('{not-json'));

    expect(outcome).toEqual({ kind: 'unauthenticated', message: 'Unauthorized' });
    expect(ran).toBe(false);
    expect(seen).toEqual(['guarded:http-api']);
    expect(h.logs().some((line) => line.message === 'Task caller refused' && line.authOutcome === 'unauthenticated:no-token')).toBe(true);
  });

  it('runs the handler inside the scope the caller gate admits it with, and logs its fields', async () => {
    const scopes: string[] = [];
    class Scoped extends WaldeApi<undefined, string> {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<string> {
        scopes.push('handler');
        return 'ok';
      }
    }
    const admitting: ITaskCallerGate = {
      admit: async () => ({
        kind: 'admitted',
        logFields: { callerId: 'user-1' },
        run: async <T>(work: () => Promise<T>): Promise<T> => {
          scopes.push('enter');
          try {
            return await work();
          } finally {
            scopes.push('exit');
          }
        },
      }),
    };
    const h = harnessOf(new Scoped(), { taskName: 'scoped', callerGate: admitting });

    const outcome = await h.runtime.execute(httpEvent(undefined));

    expect(outcome.kind).toBe('succeeded');
    expect(scopes).toEqual(['enter', 'handler', 'exit']);
    expect(h.logs().some((line) => line.message === 'Task succeeded' && line.callerId === 'user-1')).toBe(true);
  });

  it('answers a WaldeForbiddenError the handler throws as forbidden, its message prefixed', async () => {
    class Owner extends WaldeApi<undefined, string> {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<string> {
        throw new WaldeForbiddenError('not your order');
      }
    }

    const outcome = await harnessOf(new Owner(), { taskName: 'owner' }).runtime.execute(httpEvent(undefined));

    expect(outcome).toEqual({ kind: 'forbidden', message: 'Forbidden: not your order' });
  });

  it('hands the handler a cloud surface built per invocation', async () => {
    const clouds: symbol[] = [];
    const marker = Symbol('cloud');
    class UsesCloud extends WaldeApi<undefined, { same: boolean }> {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<{ same: boolean }> {
        const first = this.context.cloud;
        const second = this.context.cloud;
        clouds.push(first as unknown as symbol, second as unknown as symbol);
        return { same: first === second };
      }
    }
    const h = harnessOf(new UsesCloud(), { cloudFactory: () => marker as unknown as ITaskCloud });

    const outcome = await h.runtime.execute(httpEvent(undefined));

    expect(outcome).toMatchObject({ kind: 'succeeded', output: { same: true } });
    expect(clouds).toEqual([marker, marker]);
  });

  it('hands the handler the stage it runs in, read for each invocation', async () => {
    class ReadsAddress extends WaldeApi<undefined, string> {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<string> {
        return `${this.context.site.url}/thanks`;
      }
    }
    const addresses = ['http://localhost:5173', 'http://localhost:5174'];
    const h = harnessOf(new ReadsAddress(), { siteFactory: () => ({ url: addresses.shift() ?? '' }) });

    expect(await h.runtime.execute(httpEvent(undefined))).toMatchObject({ kind: 'succeeded', output: 'http://localhost:5173/thanks' });
    expect(await h.runtime.execute(httpEvent(undefined))).toMatchObject({ kind: 'succeeded', output: 'http://localhost:5174/thanks' });
  });

  it('keeps overlapping invocations isolated: each handler reads its own execution, event and completion metadata', async () => {
    const seen: Array<{ id: string; path: string; headers: unknown }> = [];
    class Slow extends WaldeApi<undefined, { id: string }> {
      readonly inputSchema = WaldeInput.none();

      async handler(): Promise<{ id: string }> {
        const mine = { id: this.context.execution.id, path: this.context.event.source.path, headers: this.context.event.id };
        await new Promise((resolve) => setTimeout(resolve, mine.id === 'req-a' ? 30 : 5));
        seen.push({ id: mine.id, path: mine.path, headers: mine.headers });
        return { id: mine.id };
      }
    }
    const h = harnessOf(new Slow(), { taskName: 'slow' });

    const [a, b] = (await Promise.all([
      h.runtime.handle(httpEvent(undefined, 'req-a', '/_walde/api/slow')),
      h.runtime.handle(httpEvent(undefined, 'req-b', '/_walde/api/other')),
    ])) as LambdaProxyResult[];

    expect(envelopeOf(a).payload).toEqual({ id: 'req-a' });
    expect(envelopeOf(b).payload).toEqual({ id: 'req-b' });
    expect(seen).toEqual([
      { id: 'req-b', path: '/_walde/api/other', headers: 'req-b' },
      { id: 'req-a', path: '/_walde/api/slow', headers: 'req-a' },
    ]);
    // Every log line belongs to one of the two executions, never to a blend.
    for (const line of h.logs()) {
      expect(['req-a', 'req-b']).toContain(line.executionId);
    }
    expect(h.logs().filter((line) => line.executionId === 'req-a').map((line) => line.message)).toEqual(['Task invoked', 'Task succeeded']);
    expect(h.logs().filter((line) => line.executionId === 'req-b').map((line) => line.message)).toEqual(['Task invoked', 'Task succeeded']);
  });
});

// ---------------------------------------------------------------------------
// An isolated registry over a test-only trigger union: two synthetic
// triggers, adapters of their own, and a Task declaring both. Nothing of the
// production unions, allowlists or default registry changes, and no cast
// bridges the test kinds to the production ones.
// ---------------------------------------------------------------------------

interface TestScheduleSource extends BaseTriggerSource<'test-schedule'> {
  readonly fireTime: string;
}

interface TestEventSource extends BaseTriggerSource<'test-event'> {
  readonly topic: string;
}

type TestTriggerSource = TestScheduleSource | TestEventSource;

interface TestCompletionMeta {
  readonly delivery: string;
}

interface TestRawEvent {
  readonly trigger: TestTriggerSource['kind'];
  readonly delivery: string;
  readonly fireTime?: string;
  readonly topic?: string;
  readonly payload?: unknown;
}

/**
 * The completion an asynchronous trigger gives an outcome: nothing on
 * success; the outcome's error rethrown, for the trigger's own retry policy,
 * on a failure or a misconfiguration; a typed validation error for an input
 * the schema refused — terminal, never retried.
 */
function completeAsynchronously(params: InvocationCompletionParams<TestTriggerSource, TestCompletionMeta>): undefined {
  const { outcome } = params;
  if (outcome.kind === 'succeeded') {
    return undefined;
  }
  if (outcome.kind === 'failed' || outcome.kind === 'misconfigured') {
    throw outcome.error;
  }
  throw new WaldeValidationError(outcome.message);
}

function decodeTestEvent(rawEvent: unknown, source: TestTriggerSource): InvocationDecodeResult<TestTriggerSource, TestCompletionMeta> {
  const event = rawEvent as TestRawEvent;
  const invocationEvent: TaskInvocationEvent<TestTriggerSource> = {
    id: `${source.kind}-${event.delivery}`,
    occurredAt: '2026-12-14T08:00:00.000Z',
    source,
  };
  const invocation: TaskInvocation<unknown, TestTriggerSource> = { event: invocationEvent, input: event.payload };
  return { ok: true, invocation, completionMeta: { delivery: event.delivery } };
}

class TestScheduleAdapter implements IInvocationAdapter<TestTriggerSource, undefined, TestCompletionMeta> {
  readonly triggerKind = 'test-schedule' as const;

  canHandle(rawEvent: unknown): boolean {
    return (rawEvent as TestRawEvent | null)?.trigger === 'test-schedule';
  }

  decode(rawEvent: unknown): InvocationDecodeResult<TestTriggerSource, TestCompletionMeta> {
    const event = rawEvent as TestRawEvent;
    return decodeTestEvent(event, { kind: 'test-schedule', fireTime: event.fireTime ?? '' });
  }

  complete(params: InvocationCompletionParams<TestTriggerSource, TestCompletionMeta>): undefined {
    return completeAsynchronously(params);
  }
}

class TestEventAdapter implements IInvocationAdapter<TestTriggerSource, undefined, TestCompletionMeta> {
  readonly triggerKind = 'test-event' as const;

  canHandle(rawEvent: unknown): boolean {
    return (rawEvent as TestRawEvent | null)?.trigger === 'test-event';
  }

  decode(rawEvent: unknown): InvocationDecodeResult<TestTriggerSource, TestCompletionMeta> {
    const event = rawEvent as TestRawEvent;
    return decodeTestEvent(event, { kind: 'test-event', topic: event.topic ?? '' });
  }

  complete(params: InvocationCompletionParams<TestTriggerSource, TestCompletionMeta>): undefined {
    return completeAsynchronously(params);
  }
}

interface OrderPayload {
  orderId: string;
}

/** A structural schema: an object with a string `orderId`, or a refusal naming the field. */
const ORDER_SCHEMA = {
  safeParse(raw: unknown): WaldeInputSchemaResult<OrderPayload> {
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw) && typeof (raw as { orderId?: unknown }).orderId === 'string') {
      return { success: true, data: { orderId: (raw as { orderId: string }).orderId } };
    }
    return { success: false, error: { issues: [{ path: ['orderId'], message: 'expected a string orderId' }] } };
  },
};

/** A Task two triggers start: one carries the order the event is about, the other nothing. */
class OnOrderTrigger extends WaldeTask<OrderPayload, string, TestTriggerSource> {
  readonly inputSchema = ORDER_SCHEMA;
  readonly triggers = [
    { [TRIGGER_BRAND]: true, kind: 'test-schedule' } satisfies WaldeTrigger<'test-schedule'>,
    { [TRIGGER_BRAND]: true, kind: 'test-event' } satisfies WaldeTrigger<'test-event'>,
  ];

  async handler(input: OrderPayload): Promise<string> {
    const source = this.context.event.source;
    // The union narrows by kind: each member reads its own fields.
    const detail = source.kind === 'test-schedule' ? `at ${source.fireTime}` : `on ${source.topic}`;
    this.context.logger.info('processing order', { orderId: input.orderId, kind: source.kind });
    return `${input.orderId} ${detail} (${this.context.execution.taskKind})`;
  }
}

/** A payload-less Task a schedule starts: no schema library, no type argument. */
class DailyDigest extends WaldeTask<undefined, void, TestScheduleSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [{ [TRIGGER_BRAND]: true, kind: 'test-schedule' } satisfies WaldeTrigger<'test-schedule'>];

  async handler(): Promise<void> {
    this.context.logger.info('running daily digest', { eventId: this.context.event.id });
  }
}

/** A Task that takes whatever the trigger carries and inspects it itself. */
class OnOpaqueEvent extends WaldeTask<unknown, string, TestEventSource> {
  readonly inputSchema = WaldeInput.unknown();
  readonly triggers = [{ [TRIGGER_BRAND]: true, kind: 'test-event' } satisfies WaldeTrigger<'test-event'>];

  async handler(input: unknown): Promise<string> {
    const narrow = typeof input === 'object' && input !== null && 'name' in input ? String(input.name) : 'unnamed';
    return `${this.context.event.source.topic}:${narrow}`;
  }
}

class Failing extends WaldeTask<undefined, never, TestScheduleSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [{ [TRIGGER_BRAND]: true, kind: 'test-schedule' } satisfies WaldeTrigger<'test-schedule'>];

  async handler(): Promise<never> {
    throw new Error('upstream unavailable');
  }
}

class Misconfigured extends WaldeTask<undefined, void, TestScheduleSource> {
  readonly triggers = [{ [TRIGGER_BRAND]: true, kind: 'test-schedule' } satisfies WaldeTrigger<'test-schedule'>];
  // Declared without an initializer: the deploy path is duck-typed, and a
  // class that never filled its schema must be caught by the runtime.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly inputSchema: any = undefined;

  async handler(): Promise<void> {}
}

function testHarness(task: RuntimeTaskInstance, taskName: string): Harness {
  const adapters = new InvocationAdapterRegistry<TestTriggerSource>([new TestScheduleAdapter(), new TestEventAdapter()]);
  return harnessOf(task, { adapters, taskName, defaultTaskKind: 'task' });
}

describe('TaskRuntime over an isolated test trigger registry', () => {
  it('runs a Task two triggers start, narrowing the source by kind inside the handler', async () => {
    const h = testHarness(new OnOrderTrigger(), 'on-order-trigger');

    const scheduled = await h.runtime.execute({ trigger: 'test-schedule', delivery: 'd1', fireTime: '08:00', payload: { orderId: 'a-1' } });
    const evented = await h.runtime.execute({ trigger: 'test-event', delivery: 'd2', topic: 'order.created', payload: { orderId: 'b-2' } });

    expect(scheduled).toMatchObject({ kind: 'succeeded', output: 'a-1 at 08:00 (task)' });
    expect(evented).toMatchObject({ kind: 'succeeded', output: 'b-2 on order.created (task)' });
    expect(h.logs().map((line) => [line.executionId, line.triggerKind])).toEqual([
      ['test-schedule-d1', 'test-schedule'],
      ['test-schedule-d1', 'test-schedule'],
      ['test-schedule-d1', 'test-schedule'],
      ['test-event-d2', 'test-event'],
      ['test-event-d2', 'test-event'],
      ['test-event-d2', 'test-event'],
    ]);
    expect(h.logs().map((line) => line.message)).toEqual([
      'Task invoked',
      'processing order',
      'Task succeeded',
      'Task invoked',
      'processing order',
      'Task succeeded',
    ]);
  });

  it('validates a typed payload before the handler, and refuses one the schema refuses', async () => {
    const h = testHarness(new OnOrderTrigger(), 'on-order-trigger');

    const refused = await h.runtime.execute({ trigger: 'test-event', delivery: 'd3', topic: 'order.created', payload: { orderId: 7 } });

    expect(refused).toEqual({
      kind: 'rejected',
      reason: 'invalid-input',
      message: 'Invalid input: orderId (expected a string orderId)',
      issues: [{ path: ['orderId'], message: 'expected a string orderId' }],
    });
    expect(h.messages()).toEqual(['Task invoked', 'Task invocation rejected']);
  });

  it('runs a payload-less Task to a void success, and refuses a payload on it', async () => {
    const h = testHarness(new DailyDigest(), 'daily-digest');

    const outcome = await h.runtime.execute({ trigger: 'test-schedule', delivery: 'd4', fireTime: '08:00' });
    const refused = await h.runtime.execute({ trigger: 'test-schedule', delivery: 'd5', fireTime: '08:00', payload: { orderId: 'x' } });

    expect(outcome).toMatchObject({ kind: 'succeeded', output: undefined });
    expect(h.logs()[1]).toMatchObject({ message: 'running daily digest', eventId: 'test-schedule-d4' });
    expect(refused).toMatchObject({ kind: 'rejected', reason: 'invalid-input', message: 'Invalid input: input (Expected no input (undefined))' });
  });

  it('passes an unknown input through unvalidated for the handler to narrow itself', async () => {
    const h = testHarness(new OnOpaqueEvent(), 'on-opaque-event');

    const outcome = await h.runtime.execute({ trigger: 'test-event', delivery: 'd6', topic: 'order.created', payload: { name: 'Ada' } });

    expect(outcome).toMatchObject({ kind: 'succeeded', output: 'order.created:Ada' });
  });

  it('propagates a handler failure to the trigger as the rethrown error, and a success as nothing', async () => {
    const failing = testHarness(new Failing(), 'failing');
    const digest = testHarness(new DailyDigest(), 'daily-digest');

    await expect(failing.runtime.handle({ trigger: 'test-schedule', delivery: 'd7', fireTime: '08:00' })).rejects.toThrow('upstream unavailable');
    expect(failing.messages()).toEqual(['Task invoked', 'Task failed']);
    await expect(digest.runtime.handle({ trigger: 'test-schedule', delivery: 'd8', fireTime: '08:00' })).resolves.toBeUndefined();
  });

  it('propagates a misconfiguration as the rethrown error, for the trigger to alert rather than retry', async () => {
    const h = testHarness(new Misconfigured(), 'misconfigured');

    await expect(h.runtime.handle({ trigger: 'test-schedule', delivery: 'd9', fireTime: '08:00' })).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(h.runtime.handle({ trigger: 'test-schedule', delivery: 'd9', fireTime: '08:00' })).rejects.toThrow('Task misconfigured is misconfigured: an input schema is required.');
  });

  it('answers a rejected input as a typed validation error the trigger must not retry, with no HTTP object in sight', async () => {
    const h = testHarness(new OnOrderTrigger(), 'on-order-trigger');

    let caught: unknown;
    try {
      await h.runtime.handle({ trigger: 'test-event', delivery: 'd10', topic: 'order.created', payload: {} });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(WaldeValidationError);
    expect((caught as WaldeValidationError).message).toMatch(/^Invalid input:/);
    expect(JSON.stringify((caught as WaldeValidationError).message)).not.toMatch(/statusCode|payload|metadata/);
    const outcome = await h.runtime.execute({ trigger: 'test-event', delivery: 'd10', topic: 'order.created', payload: {} });
    expect(outcome.kind).toBe('rejected');
  });

  it('refuses an event of a kind the Task does not declare, though the registry holds its adapter', async () => {
    const h = testHarness(new DailyDigest(), 'daily-digest');

    const outcome = await h.runtime.execute({ trigger: 'test-event', delivery: 'd11', topic: 'order.created' });

    expect(outcome).toMatchObject({ kind: 'misconfigured', reason: 'unauthorized-trigger' });
    if (outcome.kind === 'misconfigured') {
      expect(outcome.message).toContain('"test-event"');
    }
  });

  it('keeps the completion metadata of overlapping invocations apart', async () => {
    const deliveries: string[] = [];
    class Slow extends WaldeTask<undefined, string, TestTriggerSource> {
      readonly inputSchema = WaldeInput.none();
      readonly triggers = [
        { [TRIGGER_BRAND]: true, kind: 'test-schedule' } satisfies WaldeTrigger<'test-schedule'>,
        { [TRIGGER_BRAND]: true, kind: 'test-event' } satisfies WaldeTrigger<'test-event'>,
      ];

      async handler(): Promise<string> {
        const mine = this.context.execution.id;
        await new Promise((resolve) => setTimeout(resolve, mine.endsWith('slow') ? 25 : 2));
        return mine;
      }
    }
    // The adapter of the slow delivery is registered first: the first adapter
    // that recognizes an event handles it, so a specific one precedes the
    // general ones.
    const adapters = new InvocationAdapterRegistry<TestTriggerSource>([
      new (class implements IInvocationAdapter<TestTriggerSource, string, TestCompletionMeta> {
        readonly triggerKind = 'test-event' as const;

        canHandle(rawEvent: unknown): boolean {
          return (rawEvent as TestRawEvent).delivery === 'slow';
        }

        decode(rawEvent: unknown): InvocationDecodeResult<TestTriggerSource, TestCompletionMeta> {
          return decodeTestEvent(rawEvent as TestRawEvent, { kind: 'test-event', topic: 'slow-topic' });
        }

        complete(params: InvocationCompletionParams<TestTriggerSource, TestCompletionMeta>): string {
          deliveries.push(params.completionMeta.delivery);
          const { outcome } = params;
          if (outcome.kind === 'succeeded') {
            return `${outcome.output as string}/${params.completionMeta.delivery}`;
          }
          throw new Error('unexpected outcome');
        }
      })(),
      new TestScheduleAdapter(),
      new TestEventAdapter(),
    ]);
    const lines: string[] = [];
    const runtime = new TaskRuntime(
      new Slow(),
      {
        adapters,
        contextProvider: nodeTaskContextProvider,
        callerGate: OPEN_TASK_CALLER_GATE,
        loggerFactory: (binding) => new JsonTaskLogger(binding, (line) => lines.push(line)),
        cloudFactory: () => ({}) as ITaskCloud,
        siteFactory: () => ({ url: 'https://shop.example.com' }),
        caseFactory: nodeTaskCaseFactory,
      },
      { taskName: 'slow', defaultTaskKind: 'task' },
    );

    const [slow, fast] = (await Promise.all([
      runtime.handle({ trigger: 'test-event', delivery: 'slow' }),
      runtime.handle({ trigger: 'test-schedule', delivery: 'fast', fireTime: 'now' }),
    ])) as string[];

    expect(slow).toBe('test-event-slow/slow');
    expect(fast).toBeUndefined();
    expect(deliveries).toEqual(['slow']);
    expect(lines.map((line) => JSON.parse(line).executionId)).toEqual(['test-event-slow', 'test-schedule-fast', 'test-schedule-fast', 'test-event-slow']);
  });

  it('leaves the production default registry untouched: it serves the HTTP trigger, then the schedule and event triggers of a Lambda and of a job, then a connector call and a step', async () => {
    const { DefaultInvocationAdapterRegistryFactory } = await import('../default-invocation-adapter-registry');
    const registry = new DefaultInvocationAdapterRegistryFactory().create();

    expect(registry.all().map((adapter) => adapter.triggerKind)).toEqual(['http-api', 'schedule', 'event', 'schedule', 'event', 'connector-call', 'workflow-step']);
    expect(registry.find({ trigger: 'test-schedule', delivery: 'x' })).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The queued triggers through their real adapters (spec
// issues/2026-12-15-scheduled-event-triggers, part 1): the authorization by
// kind, id and event name, the parsed input on the source, and what the
// completion forwards.
// ---------------------------------------------------------------------------

interface LeadCreated {
  leadId: string;
}

const LEAD_SCHEMA = {
  safeParse(raw: unknown): WaldeInputSchemaResult<LeadCreated> {
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw) && typeof (raw as { leadId?: unknown }).leadId === 'string') {
      // Parses to a fresh value, so a test can tell the parsed data from the raw envelope data.
      return { success: true, data: { leadId: (raw as { leadId: string }).leadId.toUpperCase() } };
    }
    return { success: false, error: { issues: [{ path: ['leadId'], message: 'expected a string leadId' }] } };
  },
};

/** A task a schedule trigger starts; the handler reports what it saw of the source. */
class OnNightly extends WaldeTask<undefined, string, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [{ [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined }];

  async handler(): Promise<string> {
    const source = this.context.event.source;
    return `${source.triggerId}@${source.scheduledTime}#${source.delivery}`;
  }
}

/** A task an event trigger starts, whose payload is the task's input. */
class OnLeadCreated extends WaldeTask<LeadCreated, string, EventTriggerSource<LeadCreated>> {
  readonly inputSchema = LEAD_SCHEMA;
  readonly triggers = [{
    [TRIGGER_BRAND]: true as const,
    kind: 'event' as const,
    id: 'on-lead',
    event: { name: 'lead.created' },
    [TRIGGER_PAYLOAD]: { leadId: '' },
  }];

  async handler(input: LeadCreated): Promise<string> {
    const source = this.context.event.source;
    // The parsed input is on the source, the same value the handler receives.
    this.context.logger.info('saw the lead', { triggerId: source.triggerId, sourceInput: source.input, handlerInput: input });
    return `${source.triggerId}:${input.leadId}`;
  }
}

class OnUnhandledEvent extends WaldeTask<unknown, string, EventTriggerSource> {
  readonly inputSchema = WaldeInput.unknown();
  readonly triggers = [{ [TRIGGER_BRAND]: true as const, kind: 'event' as const, id: 'on-quote', event: { name: 'quote.accepted' }, [TRIGGER_PAYLOAD]: {} as never }];

  async handler(input: unknown): Promise<string> {
    void input;
    throw new Error('a record of an undeclared event must never run the handler');
  }
}

class FailingOnTick extends WaldeTask<undefined, never, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [{ [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined }];

  async handler(): Promise<never> {
    throw new Error('upstream unavailable');
  }
}

function queuedHarness<TSource extends BaseTriggerSource<string, unknown>>(taskName: string, source: TSource) {
  const forwarder = new RecordingDeadLetterForwarder();
  const adapters = createQueuedInvocationAdapters(forwarder);
  const context = createTaskContext({ taskName, taskKind: 'task', source });
  const logger: RecordingTaskLogger = context.logger;
  return { forwarder, adapters, params: { context, input: undefined, adapters }, logger };
}

const SCHEDULE_SOURCE: ScheduleTriggerSource = { kind: 'schedule', triggerId: 'nightly', scheduleName: `${STEM}-nightly`, scheduledTime: '2026-12-16T07:00:00Z', delivery: 1, input: undefined };
const EVENT_SOURCE: EventTriggerSource<LeadCreated> = { kind: 'event', triggerId: 'on-lead', name: 'lead.created', eventId: 'e-1', publishedAt: '2026-12-16T09:14:02.511Z', publisher: 'submit-lead', delivery: 1, input: { leadId: 'l-1' } };

describe('TaskRuntime over the queued adapters', () => {
  it('authorizes a tick whose message group names a declared schedule trigger, and logs its trigger id', async () => {
    const h = queuedHarness('daily-lead-digest', SCHEDULE_SOURCE);

    // The task takes no input, so its tick carries none.
    const outcome = await invokeTask(new OnNightly(), { ...h.params, rawEvent: scheduleRecord({ body: tickEnvelope({ data: undefined }), messageGroupId: 'nightly' }) });

    expect(outcome).toEqual({ kind: 'succeeded', output: 'nightly@2026-12-16T07:00:00Z#1', durationMs: expect.any(Number) });
    expect(h.logger.entries('INFO').find((entry) => entry.message === 'Task invoked')?.fields).toMatchObject({ triggerId: 'nightly', triggerSource: expect.objectContaining({ kind: 'schedule' }) });
  });

  it('refuses a tick of a trigger the task no longer declares: the handler never runs, and the record is forwarded as trigger-not-declared, named by its group', async () => {
    const h = queuedHarness('daily-lead-digest', SCHEDULE_SOURCE);
    const body = tickEnvelope({ data: undefined });
    const rawEvent = scheduleRecord({ body, messageGroupId: 'poll' });

    const outcome = await invokeTask(new OnNightly(), { ...h.params, rawEvent });

    expect(outcome).toMatchObject({ kind: 'misconfigured', reason: 'unauthorized-trigger', message: expect.stringContaining('does not declare the trigger "schedule" with the id "poll"') });
    expect(h.logger.messages('INFO')).not.toContain('Task invoked');

    await expect(handleTask(new OnNightly(), { ...h.params, rawEvent })).resolves.toBeUndefined();
    expect(h.forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'trigger-not-declared', trigger: 'poll', taskName: 'daily-lead-digest', messageGroupId: 'poll', body })]);
  });

  it('resolves an event by its name to the declared event trigger, whose id becomes the source\'s trigger id', async () => {
    const h = queuedHarness('sync-crm', EVENT_SOURCE);

    const outcome = await invokeTask(new OnLeadCreated(), { ...h.params, rawEvent: eventRecord({ body: eventEnvelope() }) });

    expect(outcome).toEqual({ kind: 'succeeded', output: 'on-lead:L-1', durationMs: expect.any(Number) });
    expect(h.logger.entries('INFO').find((entry) => entry.message === 'Task invoked')?.fields).toMatchObject({ triggerId: 'on-lead' });
    // The parsed input is on the source: the schema uppercased the id, and the handler's argument is that same value.
    expect(h.logger.entries('INFO').find((entry) => entry.message === 'saw the lead')?.fields).toEqual({
      triggerId: 'on-lead',
      sourceInput: { leadId: 'L-1' },
      handlerInput: { leadId: 'L-1' },
    });
  });

  it('refuses an event whose name no trigger of the task declares, and forwards it as trigger-not-declared named event:<name>', async () => {
    const h = queuedHarness('sync-crm', EVENT_SOURCE);
    const rawEvent = eventRecord({ body: eventEnvelope({ op: 'lead.updated' }) });

    const outcome = await invokeTask(new OnLeadCreated(), { ...h.params, rawEvent });

    expect(outcome).toMatchObject({ kind: 'misconfigured', reason: 'unauthorized-trigger', message: expect.stringContaining('does not declare an event trigger for the event "lead.updated"') });
    await handleTask(new OnLeadCreated(), { ...h.params, rawEvent });
    expect(h.forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'trigger-not-declared', trigger: 'event:lead.updated' })]);
  });

  it('refuses a record of the other queued kind: an event record on a task that declares a schedule alone', async () => {
    const h = queuedHarness('daily-lead-digest', SCHEDULE_SOURCE);

    const outcome = await invokeTask(new OnNightly(), { ...h.params, rawEvent: eventRecord({ body: eventEnvelope() }) });

    expect(outcome).toMatchObject({ kind: 'misconfigured', reason: 'unauthorized-trigger', message: expect.stringContaining('does not declare the trigger "event"') });
  });

  it('forwards a payload the input schema refuses as invalid-input, with the body verbatim, and acknowledges it once the forward resolved', async () => {
    const h = queuedHarness('sync-crm', EVENT_SOURCE);
    const rawEvent = eventRecord({ body: eventEnvelope({ data: { leadId: 42 } }) });

    const outcome = await invokeTask(new OnLeadCreated(), { ...h.params, rawEvent });
    expect(outcome).toMatchObject({ kind: 'rejected', reason: 'invalid-input' });

    await expect(handleTask(new OnLeadCreated(), { ...h.params, rawEvent })).resolves.toBeUndefined();
    expect(h.forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'invalid-input', trigger: 'on-lead', body: eventEnvelope({ data: { leadId: 42 } }), message: expect.stringContaining('Invalid input:') })]);
  });

  it('forwards a malformed record as malformed-payload, naming no trigger the task declares', async () => {
    const h = queuedHarness('sync-crm', EVENT_SOURCE);

    await handleTask(new OnLeadCreated(), { ...h.params, rawEvent: eventRecord({ body: 'not an envelope' }) });

    expect(h.forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'malformed-payload', trigger: 'event:', body: 'not an envelope' })]);
  });

  it('forwards a probe record on the first delivery and on a redelivery alike, as probe, and never runs the handler', async () => {
    for (const receiveCount of [1, 3]) {
      const h = queuedHarness('sync-crm', EVENT_SOURCE);
      const rawEvent = eventRecord({ body: eventEnvelope(), probe: 'nonce-P', receiveCount });

      await expect(handleTask(new OnLeadCreated(), { ...h.params, rawEvent })).resolves.toBeUndefined();

      expect(h.forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'probe', probe: 'nonce-P', body: eventEnvelope() })]);
      expect(h.logger.messages('INFO')).not.toContain('Task invoked');
      expect(h.logger.messages('INFO')).toContain('Task invocation probe forwarded');
    }
  });

  it('throws a handler failure out of the completion, so the record returns, and forwards nothing', async () => {
    const h = queuedHarness('daily-lead-digest', SCHEDULE_SOURCE);

    await expect(handleTask(new FailingOnTick(), { ...h.params, rawEvent: scheduleRecord({ body: tickEnvelope({ data: undefined }) }) })).rejects.toThrow('upstream unavailable');

    // A tick whose data fails the task's input schema is a rejection, forwarded as invalid-input.
    const rejecting = queuedHarness('daily-lead-digest', SCHEDULE_SOURCE);
    await handleTask(new FailingOnTick(), { ...rejecting.params, rawEvent: scheduleRecord({ body: tickEnvelope() }) });
    expect(rejecting.forwarder.forwards).toEqual([expect.objectContaining({ rejection: 'invalid-input', trigger: 'nightly', messageGroupId: 'nightly' })]);

    expect(h.forwarder.forwards).toEqual([]);
  });

  it('logs the forward with the dead-letter attributes of the record', async () => {
    const h = queuedHarness('sync-crm', EVENT_SOURCE);

    await handleTask(new OnLeadCreated(), { ...h.params, rawEvent: eventRecord({ body: eventEnvelope({ data: { leadId: 42 } }) }) });

    expect(h.logger.entries('INFO').find((entry) => entry.message === 'Task invocation forwarded')?.fields).toMatchObject({
      rejection: 'invalid-input',
      task: 'sync-crm',
      trigger: 'on-lead',
      executionId: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a',
      queueName: `${STEM}-events`,
      messageId: 'msg-1',
      delivery: 1,
    });
  });
});

describe('TaskRuntime and the step of a workflow', () => {
  const TOTAL_SCHEMA = z.object({ total: z.number().default(0), note: z.string().transform((note) => note.trim()).optional() });

  /** A task that declares no trigger and answers `output`. */
  const stepTask = (output: unknown, members: Record<string, unknown> = {}): { task: RuntimeTaskInstance; handler: ReturnType<typeof vi.fn> } => {
    const handler = vi.fn(async (_input: unknown) => output);
    return { task: { taskKind: 'task', triggers: [], inputSchema: WaldeInput.unknown(), outputSchema: TOTAL_SCHEMA, handler, ...members } as RuntimeTaskInstance, handler };
  };
  const stepHarness = (task: RuntimeTaskInstance): Harness => harnessOf(task, {
    adapters: new InvocationAdapterRegistry<any, any, any>([new HttpApiInvocationAdapter(), new WorkflowStepInvocationAdapter(new RecordingStepPayloads())]),
    taskName: 'create-order',
    defaultTaskKind: 'task',
  });

  it('runs a task that declares no trigger, under the id of the step, and answers the parsed output', async () => {
    const { task, handler } = stepTask({ note: ' thin crust ', extra: true });
    const h = stepHarness(task);

    expect(await h.runtime.execute(stepInvocation())).toEqual({ kind: 'succeeded', output: { total: 0, note: 'thin crust' }, durationMs: expect.any(Number) });
    expect(handler).toHaveBeenCalledWith({ item: 'pizza' });
    expect(h.logs().map(({ message, executionId }) => [message, executionId])).toEqual([['Task invoked', STEP_EVENT_ID], ['Task succeeded', STEP_EVENT_ID]]);
  });

  it('refuses a task without an outputSchema', async () => {
    const { task, handler } = stepTask({}, { outputSchema: undefined });
    expect(await stepHarness(task).runtime.execute(stepInvocation())).toMatchObject({
      kind: 'misconfigured', reason: 'unauthorized-trigger', message: 'Task create-order cannot run as a step of a workflow, because it declares no `outputSchema`.',
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses a message for another task', async () => {
    const { task, handler } = stepTask({});
    expect(await stepHarness(task).runtime.execute(stepInvocation({ task: { name: 'ship-order', version: 1 } }))).toMatchObject({
      kind: 'misconfigured', reason: 'unknown-route', message: 'Task create-order received an invocation for the task "ship-order".',
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('does not run the handler after the deadline', async () => {
    const { task, handler } = stepTask({});
    expect(await stepHarness(task).runtime.execute(stepInvocation({ deadline: new Date(Date.now() - 1).toISOString() }))).toEqual({
      kind: 'rejected', reason: 'not-started', message: 'The task could not be started: its deadline had passed.', issues: [],
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('does not start a step whose environment cannot be loaded, and keeps the error in the log', async () => {
    const { task, handler } = stepTask({}, { loadEnvironment: async () => { throw new Error('Rate exceeded'); } });
    const h = stepHarness(task);
    expect(await h.runtime.execute(stepInvocation())).toEqual({
      kind: 'rejected', reason: 'not-started', message: 'The task could not be started: its environment could not be loaded, because Rate exceeded.', issues: [],
    });
    expect(handler).not.toHaveBeenCalled();
    expect(h.logs().at(-1)).toMatchObject({ message: 'Task failed', severity: 'ERROR', errorMessage: 'Rate exceeded', errorStack: expect.any(String) });
  });

  it('refuses the input of a step when the schema throws, and says what it threw in the log alone', async () => {
    const inputSchema = z.object({ item: z.string().transform((text) => JSON.parse(text) as unknown) });
    const { task, handler } = stepTask({}, { inputSchema });
    const h = stepHarness(task);
    const outcome = await h.runtime.execute(stepInvocation());
    expect(outcome).toMatchObject({ kind: 'rejected', reason: 'invalid-input', issues: [{ path: [], message: 'the schema threw an error, which the log of the task has' }] });
    expect(JSON.stringify(outcome)).not.toContain('pizza');
    expect(handler).not.toHaveBeenCalled();
    expect(h.logs().at(-1)).toMatchObject({ message: 'Task failed', severity: 'ERROR', errorName: 'SyntaxError', errorMessage: expect.stringContaining('pizza') });
  });

  it('leaves both failures as they are under every other trigger', async () => {
    const api = { taskKind: 'api', triggers: undefined };
    const environment = stepTask({}, { ...api, loadEnvironment: async () => { throw new Error('Rate exceeded'); } });
    expect(await stepHarness(environment.task).runtime.execute(httpEvent('{}'))).toMatchObject({ kind: 'failed', message: 'Rate exceeded' });
    const schema = stepTask({}, { ...api, inputSchema: { safeParse: () => { throw new Error('schema bug'); } } });
    expect(await stepHarness(schema.task).runtime.execute(httpEvent('{}'))).toMatchObject({ kind: 'failed', message: 'schema bug' });
  });

  it('refuses an output the schema does not accept, naming fields and rules and no value', async () => {
    const outcome = await stepHarness(stepTask({ total: 'secret-value', note: 7 }).task).runtime.execute(stepInvocation());
    expect(outcome).toMatchObject({ kind: 'failed', reason: 'invalid-output', message: expect.stringMatching(/^The step returned an output that outputSchema refuses: total \(.*\); note \(.*\)\.$/) });
    expect(JSON.stringify(outcome)).not.toContain('secret-value');
    const whole = await stepHarness(stepTask('text').task).runtime.execute(stepInvocation());
    expect((whole as { message: string }).message).toMatch(/refuses: output \(/);
  });

  it('reads a handler that returns nothing as an empty object, and null as null', async () => {
    const outputSchema = z.object({});
    expect(await stepHarness(stepTask(undefined, { outputSchema }).task).runtime.execute(stepInvocation())).toMatchObject({ kind: 'succeeded', output: {} });
    expect(await stepHarness(stepTask(null, { outputSchema }).task).runtime.execute(stepInvocation())).toMatchObject({ kind: 'failed', reason: 'invalid-output' });
  });

  it('gives a task that takes no input undefined for the empty input of a step, and refuses fields', async () => {
    const { task, handler } = stepTask({}, { inputSchema: WaldeInput.none() });
    expect(await stepHarness(task).runtime.execute(stepInvocation({ input: { kind: 'inline', value: {} } }))).toMatchObject({ kind: 'succeeded' });
    expect(handler).toHaveBeenCalledWith(undefined);
    expect(await stepHarness(task).runtime.execute(stepInvocation())).toMatchObject({ kind: 'rejected', reason: 'invalid-input' });
  });

  it('parses the output inside the context of the run', async () => {
    const seen: unknown[] = [];
    const outputSchema = { safeParse: (data: unknown) => { seen.push(nodeTaskContextProvider.current()?.event.id); return { success: true, data }; } };
    await stepHarness(stepTask({}, { outputSchema }).task).runtime.execute(stepInvocation());
    expect(seen).toEqual([STEP_EVENT_ID]);
  });

  it('leaves the output of every other trigger as the handler returned it', async () => {
    const { task } = stepTask({ total: 'not a number' }, { taskKind: 'api', triggers: undefined });
    expect(await stepHarness(task).runtime.execute(httpEvent('{}'))).toMatchObject({ kind: 'succeeded', output: { total: 'not a number' } });
  });
});

describe('TaskRuntime and the timeout of a step', () => {
  const NOW = Date.parse('2026-12-24T10:00:00.000Z');
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A task that ends after `endsAfterMs` with an error, whatever its signal says. */
  const deafHarness = (endsAfterMs: number): Harness => {
    const handler = (): Promise<never> => new Promise((_resolve, reject) => {
      setTimeout(() => reject(new Error('The shop never answered')), endsAfterMs);
    });
    const task = { taskKind: 'task', triggers: [], inputSchema: WaldeInput.unknown(), outputSchema: z.object({}), handler } as RuntimeTaskInstance;
    return harnessOf(task, {
      adapters: new InvocationAdapterRegistry<any, any, any>([new HttpApiInvocationAdapter(), new WorkflowStepInvocationAdapter(new RecordingStepPayloads())]),
      taskName: 'create-order',
      defaultTaskKind: 'task',
    });
  };
  const step = (timeoutSeconds: number | null) => stepInvocation({ timeoutSeconds, deadline: new Date(NOW + 600_000).toISOString() });
  /** Lambda's context, which stops the function `seconds` after now. */
  const lambdaFor = (seconds: number) => ({ ...LAMBDA_HOST, getRemainingTimeInMillis: () => NOW + seconds * 1_000 - Date.now() });

  it('ends the attempt two seconds after the timeout, and logs what the handler does later', async () => {
    const h = deafHarness(60_000);
    const running = h.runtime.handle(step(10), lambdaFor(300));
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await running).toMatchObject({
      outcome: 'failed', startedAt: '2026-12-24T10:00:00.000Z', endedAt: '2026-12-24T10:00:12.000Z',
      error: { code: 'step-timeout', message: 'The step did not finish within its timeout of 10 seconds.' },
    });
    expect(h.logs().at(-1)).toMatchObject({ message: 'Task failed', severity: 'ERROR', errorName: 'StepTimeoutError' });

    await vi.advanceTimersByTimeAsync(48_000);
    expect(h.logs().at(-1)).toMatchObject({
      ...{ message: 'Task failed after its timeout', severity: 'WARN', executionId: STEP_EVENT_ID, errorId: STEP_EVENT_ID },
      errorMessage: 'The shop never answered',
    });
  });

  it.each([
    ['a step without a timeout', null, 300],
    ['a step whose Lambda stops before the two seconds are over', 10, 11],
  ])('waits for the handler of %s', async (_name, timeoutSeconds, lambdaSeconds) => {
    const ended = vi.fn();
    void deafHarness(20_000).runtime.handle(step(timeoutSeconds), lambdaFor(lambdaSeconds)).then(ended);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('leaves every other trigger alone, whatever its body says', async () => {
    const task = { taskKind: 'api', triggers: undefined, inputSchema: WaldeInput.unknown(), handler: () => new Promise((resolve) => setTimeout(() => resolve('done'), 20_000)) };
    const running = harnessOf(task as unknown as RuntimeTaskInstance).runtime.execute(httpEvent('{"timeoutSeconds":1}'), lambdaFor(300));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await running).toMatchObject({ kind: 'succeeded', output: 'done' });
  });
});

describe('TaskRuntime and this.context.signal', () => {
  class Waiting extends WaldeApi<unknown, string> {
    readonly inputSchema = WaldeInput.unknown();
    readonly outputSchema = z.string();
    static last: AbortSignal;

    /** Ends when the signal fires, and says why. */
    async handler(): Promise<string> {
      Waiting.last = this.context.signal;
      return await new Promise((resolve) => {
        this.context.signal.addEventListener('abort', () => resolve((this.context.signal.reason as DOMException).name), { once: true });
      });
    }
  }
  const runtime = (): TaskRuntime<unknown, unknown> => harnessOf(new Waiting(), {
    adapters: new InvocationAdapterRegistry<any, any, any>([new HttpApiInvocationAdapter(), new WorkflowStepInvocationAdapter(new RecordingStepPayloads())]),
    taskName: 'create-order',
  }).runtime;

  it('fires before Lambda stops the function under every trigger, and at the deadline of a step', async () => {
    const host = { ...LAMBDA_HOST, getRemainingTimeInMillis: () => 40 };
    expect(await runtime().execute(httpEvent('{}'), host)).toMatchObject({ output: 'TimeoutError' });
    const step = stepInvocation({ deadline: new Date(Date.now() + 40).toISOString() });
    expect(await runtime().execute(step, LAMBDA_HOST)).toMatchObject({ output: 'TimeoutError' });
  });

  it('fires with the stop signal of a container', async () => {
    const stop = new AbortController();
    const running = runtime().execute(httpEvent('{}'), { ...LAMBDA_HOST, stopSignal: stop.signal });
    await vi.waitFor(() => expect(Waiting.last?.aborted).toBe(false));
    stop.abort(new DOMException('The container was asked to stop', 'AbortError'));
    expect(await running).toMatchObject({ output: 'AbortError' });
  });

  it('does not fire once the handler has ended', async () => {
    let signal: AbortSignal | undefined;
    class Quick extends WaldeApi<unknown, void> {
      readonly inputSchema = WaldeInput.unknown();
      async handler(): Promise<void> {
        signal = this.context.signal;
      }
    }
    await harnessOf(new Quick()).runtime.execute(httpEvent('{}'), { ...LAMBDA_HOST, getRemainingTimeInMillis: () => 40 });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(signal?.aborted).toBe(false);
  });
});
