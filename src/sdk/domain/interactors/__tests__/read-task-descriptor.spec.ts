import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { STEP_CONTRACT_VERSION } from '@/sdk/contracts/workflow-step/v1/step-contract-version';
import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import type { WaldeRawRequest } from '@/sdk/domain/entities/raw-request';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { WaldeEnv } from '@/sdk/domain/entities/environment';
import { WaldeStore } from '@/sdk/domain/entities/store';
import { WaldeWhatsApp } from '@/sdk/domain/entities/channel-connectors';
import { WaldeStripe } from '@/sdk/domain/entities/stripe';
import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput, type WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import { SCHEDULE_BRAND, TRIGGER_BRAND, WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import { CONTAINER_SIZES } from '@/sdk/domain/entities/container-runtime-rule';
import { WaldeRuntime } from '@/sdk/domain/entities/task-runtime-declaration';
import { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { EVENT_BRAND } from '@/sdk/domain/entities/walde-event';
import type { WaldeTrigger as WaldeTriggerDescriptor } from '@/sdk/domain/entities/task-trigger';
import { WaldeCallbackStep } from '@/sdk/domain/entities/workflow/walde-callback-step';
import { type WaldeHumanQuestion, WaldeHumanStep } from '@/sdk/domain/entities/workflow/walde-human-step';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudTaskDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { readTaskDescriptor } from '../cloud/read-task-descriptor';

/**
 * `readTaskDescriptor` is what the push's generated entry calls inside its
 * child process for every task file: one read of every member the descriptor
 * carries, validated with the rules of the authoring surface.
 */

const TASKS_DIR = '/project/dev/cloud/src/tasks';
const APIS_DIR = '/project/dev/cloud/src/apis';

class LeadsStore extends WaldeStore {
  static readonly partitionKey = 'email';
}

class ContactForm extends WaldeApi<{ email: string }, { received: boolean }> {
  readonly inputSchema = WaldeInput.none();
  readonly permissions = [LeadsStore.grant().write()];
  readonly environment = {
    CRM_BASE_URL: WaldeEnv.variable({ schema: WaldeInput.none() as never }),
    CRM_API_TOKEN: WaldeEnv.secret(),
  };

  async handler(): Promise<{ received: boolean }> {
    return { received: true };
  }
}

/** An API exported under another name than its file's, as a legacy directory may hold. */
class UnderAnotherName extends WaldeApi<undefined, void> {
  readonly inputSchema = WaldeInput.none();

  async handler(): Promise<void> {}
}

class PlainTask extends WaldeTask {
  readonly inputSchema = WaldeInput.none();
  readonly triggers: readonly WaldeTriggerDescriptor<'http-api'>[] = [];

  async handler(): Promise<void> {}
}

/** A duck-typed handler of the legacy directory: it extends nothing and carries no kind and no triggers. */
class DuckTyped {
  readonly inputSchema = WaldeInput.none();
  readonly permissions = [LeadsStore.grant().read()];

  async handler(): Promise<void> {}
}

const fileOf = (directory: string, name: string): string => path.join(directory, `${name}.ts`);

describe('readTaskDescriptor', () => {
  let rootDir: string;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-read-task-descriptor-'));
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  it('refuses an HTTP task whose route API Gateway reserves, declared or implied by the legacy directory, and reads a plain task of that name (#1763)', () => {
    for (const name of ['ping', 'sping']) {
      expect(() => readTaskDescriptor(new ContactForm(), { filePath: fileOf(TASKS_DIR, name), sourceKind: 'tasks', authPools: null }))
        .toThrow(WaldeConfigurationError);
      expect(() => readTaskDescriptor(new DuckTyped(), { filePath: fileOf(APIS_DIR, name), sourceKind: 'apis', authPools: null }))
        .toThrow(/reserved: API Gateway answers \/(s)?ping itself/);
    }
    // A task with no HTTP trigger has no route to shadow.
    expect(readTaskDescriptor(new PlainTask(), { filePath: fileOf(TASKS_DIR, 'ping'), sourceKind: 'tasks', authPools: null }).triggers).toEqual([]);
  });

  it('carries the path an API declares as its route, beside its name, and none for an API at its name (#2045)', () => {
    class StripeWebhook extends ContactForm {
      readonly path = 'webhooks/stripe';
    }
    const read = readTaskDescriptor(new StripeWebhook(), { filePath: fileOf(TASKS_DIR, 'stripe-webhook'), sourceKind: 'tasks', authPools: null });
    expect(read).toMatchObject({ name: 'stripe-webhook', declaredPath: 'webhooks/stripe', triggers: [{ kind: 'http-api', routeName: 'webhooks/stripe' }] });

    const ping = readTaskDescriptor(new StripeWebhook(), { filePath: fileOf(TASKS_DIR, 'ping'), sourceKind: 'tasks', authPools: null });
    expect(ping).toMatchObject({ name: 'ping', declaredPath: 'webhooks/stripe' });

    const preset = readTaskDescriptor(new StripeWebhook(), { filePath: '/project/dev/cloud/src/presets/billing.ts', name: 'billing-hook', sourceKind: 'tasks', authPools: null });
    expect(preset).toMatchObject({ name: 'billing-hook', declaredPath: 'webhooks/stripe' });

    expect(readTaskDescriptor(new ContactForm(), { filePath: fileOf(TASKS_DIR, 'contact-form'), sourceKind: 'tasks', authPools: null })).not.toHaveProperty('declaredPath');
  });

  it.each([
    [42, 'declares the path 42; a path is 1 to 5 parts joined by "/", at most 120 characters, and each part is lowercase letters, digits or dashes that never start or end with a dash, such as "webhooks/stripe".'],
    ['Webhooks/{id}', 'declares the path "Webhooks/{id}"; a path is 1 to 5 parts joined by "/", at most 120 characters, and each part is lowercase letters, digits or dashes that never start or end with a dash, such as "webhooks/stripe".'],
    ['/_walde/api/stripe', 'declares the path "/_walde/api/stripe"; write only what follows /_walde/api/, such as "webhooks/stripe".'],
    ['ping/stripe', 'declares the path "ping/stripe"; API Gateway answers /ping and /sping itself as its health check, so a path cannot start with them.'],
  ])('refuses the declared path %j, naming the file (#2045)', (declared, message) => {
    const file = fileOf(TASKS_DIR, 'contact-form');
    const read = (): unknown => readTaskDescriptor(Object.assign(new ContactForm(), { path: declared }), { filePath: file, sourceKind: 'tasks', authPools: null });
    expect(read).toThrow(new WaldeConfigurationError(`The task file "${file}" ${message}`));
  });

  it('leaves a path member of a plain task alone: it is the developer\'s own', () => {
    const read = readTaskDescriptor(Object.assign(new PlainTask(), { path: '/tmp/Export.csv' }), { filePath: fileOf(TASKS_DIR, 'export'), sourceKind: 'tasks', authPools: null });
    expect(read).not.toHaveProperty('declaredPath');
  });

  it('reads an API task of the tasks directory: its name from the file, its kind, its HTTP trigger and route, its permissions, its auth rule and its environment', () => {
    const descriptor = readTaskDescriptor(new ContactForm(), { filePath: fileOf(TASKS_DIR, 'contact-form'), sourceKind: 'tasks', authPools: null });

    expect(descriptor).toEqual({
      name: 'contact-form',
      kind: 'api',
      triggers: [{ kind: 'http-api', routeName: 'contact-form' }],
      permissions: [{ kind: 'store', name: 'leads', capabilities: ['write'] }],
      auth: PUBLIC_CLOUD_API_AUTH_RULE,
      environment: [
        { name: 'CRM_API_TOKEN', kind: 'secret', required: true },
        { name: 'CRM_BASE_URL', kind: 'variable', required: true },
      ],
      runtime: { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 },
      stepContract: null,
    });
    expect(Object.isFrozen(descriptor)).toBe(true);
    expect(Object.isFrozen(descriptor.triggers[0])).toBe(true);
    expect(Object.isFrozen(descriptor.permissions)).toBe(true);
  });

  it('names the route after the file, whatever the class is called', () => {
    const descriptor = readTaskDescriptor(new UnderAnotherName(), { filePath: fileOf(TASKS_DIR, 'status-api'), sourceKind: 'tasks', authPools: null });

    expect(descriptor.name).toBe('status-api');
    expect(descriptor.triggers).toEqual([{ kind: 'http-api', routeName: 'status-api' }]);
  });

  it('reads an API task of the legacy directory exactly as one of the tasks directory', () => {
    const descriptor = readTaskDescriptor(new ContactForm(), { filePath: fileOf(APIS_DIR, 'contact-form'), sourceKind: 'apis', authPools: null });

    expect(descriptor).toEqual(readTaskDescriptor(new ContactForm(), { filePath: fileOf(TASKS_DIR, 'contact-form'), sourceKind: 'tasks', authPools: null }));
  });

  it('reads a duck-typed handler of the legacy directory as an API reached over HTTP, with no triggers member at all', () => {
    const descriptor = readTaskDescriptor(new DuckTyped(), { filePath: fileOf(APIS_DIR, 'status-api'), sourceKind: 'apis', authPools: null });

    expect(descriptor).toEqual({
      name: 'status-api',
      kind: 'api',
      triggers: [{ kind: 'http-api', routeName: 'status-api' }],
      permissions: [{ kind: 'store', name: 'leads', capabilities: ['read'] }],
      auth: PUBLIC_CLOUD_API_AUTH_RULE,
      environment: [],
      runtime: { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 },
      stepContract: null,
    });
  });

  it('gives a task and an API with an outputSchema the version of the step messages this SDK understands (#2053)', () => {
    const outputSchema = WaldeInput.unknown();
    const contractOf = (instance: object): unknown =>
      readTaskDescriptor(instance, { filePath: fileOf(TASKS_DIR, 'classify'), sourceKind: 'tasks', authPools: null }).stepContract;

    expect(contractOf(Object.assign(new PlainTask(), { outputSchema }))).toBe(STEP_CONTRACT_VERSION);
    expect(contractOf(Object.assign(new ContactForm(), { outputSchema }))).toBe(STEP_CONTRACT_VERSION);
    for (const notASchema of [undefined, null, {}, { safeParse: true }, 'schema']) {
      expect(contractOf(Object.assign(new PlainTask(), { outputSchema: notASchema }))).toBeNull();
    }
  });

  it('reads a plain WaldeTask as kind task with the triggers it declares — none here', () => {
    const descriptor = readTaskDescriptor(new PlainTask(), { filePath: fileOf(TASKS_DIR, 'daily-digest'), sourceKind: 'tasks', authPools: null });

    expect(descriptor).toMatchObject({ name: 'daily-digest', kind: 'task', triggers: [] });
  });

  it('reads a callback step of the steps directory as a kind of its own, and refuses it in every other', () => {
    class RequestQuote extends WaldeCallbackStep<undefined, { price: number }> {
      readonly inputSchema = WaldeInput.none();
      readonly outputSchema = z.object({ price: z.number() });
      readonly permissions = [LeadsStore.grant().read()];

      async send(): Promise<void> {}
    }
    const read = (directory: string, sourceKind: 'tasks' | 'apis' | 'callback'): CloudTaskDescriptor =>
      readTaskDescriptor(new RequestQuote(), { filePath: fileOf(directory, 'request-quote'), sourceKind, authPools: null });

    expect(read('/project/dev/cloud/src/steps', 'callback')).toMatchObject({
      ...{ name: 'request-quote', kind: 'callback', triggers: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, stepContract: STEP_CONTRACT_VERSION },
      permissions: [{ kind: 'store', name: 'leads', capabilities: ['read'] }],
    });
    expect(() => read(TASKS_DIR, 'tasks')).toThrow(new WaldeConfigurationError('dev/cloud/src/tasks/request-quote.ts exports the callback step "request-quote"; move it to dev/cloud/src/steps.'));
    expect(() => read(APIS_DIR, 'apis')).toThrow(new WaldeConfigurationError('dev/cloud/src/apis/request-quote.ts exports the callback step "request-quote"; move it to dev/cloud/src/steps.'));
  });

  it('reads a human step of the steps directory as a kind of its own, whatever a subclass says, and refuses it in every other', () => {
    class ApproveRefund extends WaldeHumanStep<undefined, { decision: string }> {
      readonly inputSchema = WaldeInput.none();
      readonly outputSchema = z.object({ decision: z.string() });
      readonly channels = ['whatsapp'] as const;
      readonly reply = { decision: 'answer' } as const;

      async ask(): Promise<WaldeHumanQuestion> {
        return { to: { scope: 'walde', userId: 'user-1' }, text: 'Approve?' };
      }
    }
    const read = (step: object, directory: string, sourceKind: 'tasks' | 'apis' | 'human'): CloudTaskDescriptor =>
      readTaskDescriptor(step, { filePath: fileOf(directory, 'approve-refund'), sourceKind, authPools: null });

    const descriptor = { name: 'approve-refund', kind: 'human', triggers: [], stepContract: STEP_CONTRACT_VERSION };
    expect(read(new ApproveRefund(), '/project/dev/cloud/src/steps', 'human')).toMatchObject(descriptor);
    expect(read(Object.assign(new ApproveRefund(), { taskKind: 'task' }), '/project/dev/cloud/src/steps', 'human')).toMatchObject(descriptor);
    expect(() => read(new ApproveRefund(), TASKS_DIR, 'tasks')).toThrow(new WaldeConfigurationError('dev/cloud/src/tasks/approve-refund.ts exports the human step "approve-refund"; move it to dev/cloud/src/steps.'));
    expect(() => read(new ApproveRefund(), APIS_DIR, 'apis')).toThrow(new WaldeConfigurationError('dev/cloud/src/apis/approve-refund.ts exports the human step "approve-refund"; move it to dev/cloud/src/steps.'));
  });

  it('reads a class of the tasks directory that declares no kind as a plain task, never as an API', () => {
    const descriptor = readTaskDescriptor(new DuckTyped(), { filePath: fileOf(TASKS_DIR, 'duck'), sourceKind: 'tasks', authPools: null });

    expect(descriptor).toMatchObject({ kind: 'task', triggers: [] });
  });

  it('refuses a branded trigger of a kind no WaldeTrigger factory builds, naming the file, the kind and the three factories', () => {
    // The deploy path never type-checks user code: this is what esbuild would bundle.
    class Scheduled extends WaldeTask<undefined, void> {
      readonly inputSchema = WaldeInput.none();
      readonly triggers = [{ [TRIGGER_BRAND]: true, kind: 'test-schedule', at: '08:00' }] as unknown as readonly WaldeTriggerDescriptor<'test-schedule'>[];

      async handler(): Promise<void> {}
    }

    expect(() => readTaskDescriptor(new Scheduled(), { filePath: fileOf(TASKS_DIR, 'digest'), sourceKind: 'tasks', authPools: null }))
      .toThrow(/tasks\/digest\.ts.*trigger of the unknown kind "test-schedule"; a trigger is one of WaldeTrigger\.httpApi\(\), WaldeTrigger\.schedule\(\.\.\.\) or WaldeTrigger\.event\(\.\.\.\)/);
  });

  it('refuses a hand-written trigger literal that no WaldeTrigger factory created, naming the file', () => {
    class HandWritten extends WaldeTask<undefined, void> {
      readonly inputSchema = WaldeInput.none();
      // The deploy path never type-checks user code: this is what esbuild would bundle.
      readonly triggers = [{ kind: 'http-api' }] as unknown as readonly WaldeTriggerDescriptor<'http-api'>[];

      async handler(): Promise<void> {}
    }

    expect(() => readTaskDescriptor(new HandWritten(), { filePath: fileOf(TASKS_DIR, 'hand-written'), sourceKind: 'tasks', authPools: null }))
      .toThrow(WaldeConfigurationError);
    expect(() => readTaskDescriptor(new HandWritten(), { filePath: fileOf(TASKS_DIR, 'hand-written'), sourceKind: 'tasks', authPools: null }))
      .toThrow(/tasks\/hand-written\.ts/);
    expect(() => readTaskDescriptor(new HandWritten(), { filePath: fileOf(TASKS_DIR, 'hand-written'), sourceKind: 'tasks', authPools: null }))
      .toThrow(/WaldeTrigger\.httpApi\(\)/);
  });

  it('refuses a triggers member that is not an array, naming the file', () => {
    class NotAnArray extends WaldeTask<undefined, void> {
      readonly inputSchema = WaldeInput.none();
      readonly triggers = WaldeTrigger.httpApi() as unknown as readonly WaldeTriggerDescriptor<'http-api'>[];

      async handler(): Promise<void> {}
    }

    expect(() => readTaskDescriptor(new NotAnArray(), { filePath: fileOf(TASKS_DIR, 'not-an-array'), sourceKind: 'tasks', authPools: null }))
      .toThrow(/"triggers" member that is not an array/);
  });

  it('refuses a source kind it does not know', () => {
    expect(() => readTaskDescriptor(new DuckTyped(), { filePath: fileOf(TASKS_DIR, 'x'), sourceKind: 'elsewhere' as never, authPools: null }))
      .toThrow(/Unknown task source kind/);
  });

  it('reads a plain task as public whatever pools the project declares: no caller reaches it over HTTP', () => {
    const descriptor = readTaskDescriptor(new PlainTask(), { filePath: fileOf(TASKS_DIR, 'daily-digest'), sourceKind: 'tasks', authPools: [] });

    expect(descriptor.auth).toEqual(PUBLIC_CLOUD_API_AUTH_RULE);
  });
});

// ---------------------------------------------------------------------------
// The schedule and event triggers (spec issues/2026-12-15-scheduled-event-
// triggers, part 1): the factories that build them arrive with parts 2 and 3,
// so these fixtures write the descriptors those factories will produce, under
// the brands they will use.
// ---------------------------------------------------------------------------

const DAILY = { type: 'daily', at: '08:00', timeZone: 'Europe/Rome' };

/** `WaldeSchedule.daily()...` as part 2 builds it: branded, its spec validated, an optional static input. */
function scheduleValue(spec: unknown = DAILY, input?: Record<string, unknown>): Record<PropertyKey, unknown> {
  return { [SCHEDULE_BRAND]: true, spec, ...(input !== undefined ? { input } : {}) };
}

/** `WaldeSchedule.every(15).minutes().withInput({...})` as part 2 builds it. */
function withInput(input: Record<string, unknown>): Record<PropertyKey, unknown> {
  return scheduleValue({ type: 'interval', every: 15, unit: 'minutes' }, input);
}

/** `WaldeEvent.define({ name })` as part 3 builds it: branded, the name, a structural payload schema. */
function eventDefinition(name: string): Record<PropertyKey, unknown> {
  return { [EVENT_BRAND]: true, name, payload: { safeParse: (raw: unknown) => ({ success: true as const, data: raw }) } };
}

/** A plain task declaring the triggers given, as a bundled class would carry them; its input schema accepts `undefined` alone unless one is given. */
function taskWithTriggers(triggers: readonly unknown[], name = 'sync-crm', inputSchema: WaldeInputSchema<unknown> = WaldeInput.none()): unknown {
  return { taskKind: 'task', inputSchema, triggers };
}

/** A schema that accepts whatever it is given, as a permissive task's would. */
const ANY_INPUT: WaldeInputSchema<unknown> = { safeParse: (raw: unknown) => ({ success: true as const, data: raw }) };

const read = (instance: unknown, name = 'sync-crm', sourceKind: 'tasks' | 'apis' = 'tasks'): ReturnType<typeof readTaskDescriptor> =>
  readTaskDescriptor(instance, { filePath: fileOf(sourceKind === 'tasks' ? TASKS_DIR : APIS_DIR, name), sourceKind, authPools: null });

function refusalOf(instance: unknown, name?: string): WaldeConfigurationError {
  try {
    read(instance, name);
  } catch (error) {
    if (error instanceof WaldeConfigurationError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected the descriptor to be refused');
}

describe('readTaskDescriptor: the schedule and event triggers', () => {
  it('reads a schedule trigger: its id, a copy of its schedule spec, and its static input when it carries one', () => {
    const descriptor = read(taskWithTriggers([
      { [TRIGGER_BRAND]: true, kind: 'schedule', id: 'nightly', schedule: scheduleValue() },
      { [TRIGGER_BRAND]: true, kind: 'schedule', id: 'poll', schedule: withInput({ region: 'eu', maxBatch: '100' }) },
    ], 'sync-crm', ANY_INPUT));

    expect(descriptor.kind).toBe('task');
    expect(descriptor.triggers).toEqual([
      { kind: 'schedule', id: 'nightly', schedule: DAILY },
      { kind: 'schedule', id: 'poll', schedule: { type: 'interval', every: 15, unit: 'minutes' }, input: { region: 'eu', maxBatch: '100' } },
    ]);
    expect('input' in descriptor.triggers[0]).toBe(false);
    expect(Object.isFrozen(descriptor.triggers[1])).toBe(true);
  });

  it('reads an event trigger: its id and the name of its definition, and nothing else of the definition', () => {
    const descriptor = read(taskWithTriggers([
      { [TRIGGER_BRAND]: true, kind: 'event', id: 'on-lead', event: eventDefinition('lead.created') },
    ]));

    expect(descriptor.triggers).toEqual([{ kind: 'event', id: 'on-lead', name: 'lead.created' }]);
  });

  it('refuses a schedule trigger with no schedule built by WaldeSchedule, naming the file, the trigger and the factory', () => {
    const error = refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'schedule', id: 'nightly', schedule: { spec: DAILY } }]));

    expect(error.message).toBe('The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "nightly" without a schedule built by WaldeSchedule; declare it with WaldeTrigger.schedule("nightly", WaldeSchedule...)');
    expect(error.details).toMatchObject({ file: '/project/dev/cloud/src/tasks/sync-crm.ts', triggerKind: 'schedule', triggerId: 'nightly' });
    expect(refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'schedule', id: 'nightly' }])).message).toContain('without a schedule built by WaldeSchedule');
  });

  it('refuses a schedule whose spec breaks the rule, naming the file, the trigger and the field', () => {
    expect(refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'schedule', id: 'nightly', schedule: scheduleValue({ type: 'daily', at: '8:00', timeZone: 'UTC' }) }])).message).toBe(
      'The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "nightly" whose "schedule.at" is "8:00"; it must be a 24-hour time of the form HH:MM.',
    );
    expect(refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'schedule', id: 'nightly', schedule: scheduleValue({ type: 'cron', expression: '0 9 * * MON *' }) }])).message).toContain('"schedule.expression" has 0 "?"');
  });

  it('refuses a static input that is not a JSON object', () => {
    expect(refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'schedule', id: 'poll', schedule: scheduleValue(DAILY, ['nope'] as unknown as Record<string, unknown>) }])).message)
      .toContain('declares the trigger "poll" with a static input that is not a JSON object');
  });

  it('refuses an id that is missing, malformed or over thirty characters, for either kind', () => {
    for (const id of [undefined, '', '-nightly', 'nightly-', 'Nightly', 'a'.repeat(31), 42]) {
      const schedule = refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'schedule', id, schedule: scheduleValue() }]));
      expect(schedule.message).toMatch(/declares a schedule trigger with an invalid id .*an id is 1 to 30 lowercase letters, digits or dashes that never start or end with a dash\./);
    }
    const event = refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'event', id: 'Bad', event: eventDefinition('lead.created') }]));
    expect(event.message).toMatch(/declares an event trigger with an invalid id "Bad"/);
    expect(read(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'schedule', id: 'a'.repeat(30), schedule: scheduleValue() }])).triggers[0]).toMatchObject({ id: 'a'.repeat(30) });
  });

  it('refuses an id two triggers of one task share, whatever their kinds', () => {
    const error = refusalOf(taskWithTriggers([
      { [TRIGGER_BRAND]: true, kind: 'event', id: 'on-lead', event: eventDefinition('lead.created') },
      { [TRIGGER_BRAND]: true, kind: 'schedule', id: 'on-lead', schedule: scheduleValue() },
    ]));

    expect(error.message).toBe('The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger id "on-lead" more than once; two triggers of one task never share an id.');
  });

  it('refuses more than ten triggers, naming the count', () => {
    const eleven = Array.from({ length: 11 }, (_, index) => ({ [TRIGGER_BRAND]: true, kind: 'event', id: `on-${index}`, event: eventDefinition(`e.${index}`) }));

    expect(refusalOf(taskWithTriggers(eleven)).message).toBe('The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares 11 triggers; a task declares at most 10.');
    expect(read(taskWithTriggers(eleven.slice(0, 10))).triggers).toHaveLength(10);
  });

  it('refuses an event trigger with no event built by WaldeEvent, naming the file, the trigger and the factory', () => {
    const error = refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'event', id: 'on-lead', event: { name: 'lead.created' } }]));

    expect(error.message).toBe('The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "on-lead" without an event built by WaldeEvent; declare it with WaldeTrigger.event("on-lead", WaldeEvent.define({...}))');
    expect(refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'event', id: 'on-lead' }])).message).toContain('without an event built by WaldeEvent');
  });

  it('refuses an event name that is malformed, too long, or reserved to the platform', () => {
    for (const name of ['Lead.created', '1lead', 'lead..created', 'lead_created', 'e'.repeat(65)]) {
      expect(refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'event', id: 'on-lead', event: eventDefinition(name) }])).message).toBe(
        `The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "on-lead" with an invalid event name "${name}"; an event name matches ^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$ and is at most 64 characters.`,
      );
    }
    for (const name of ['notification.admin', 'walde.schedule.tick', 'walde.probe']) {
      expect(refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'event', id: 'on-lead', event: eventDefinition(name) }])).message).toBe(
        `The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "on-lead" with the reserved event name "${name}"; the prefixes notification. and walde. belong to the platform.`,
      );
    }
  });

  it('reads a subscription to an event of the platform by its name', () => {
    expect(read(taskWithTriggers([WaldeTrigger.event('on-whatsapp', WaldeWhatsApp.Message), WaldeTrigger.event('on-status', WaldeWhatsApp.Status)])).triggers).toEqual([
      { kind: 'event', id: 'on-whatsapp', name: 'walde.whatsapp.message' },
      { kind: 'event', id: 'on-status', name: 'walde.whatsapp.status' },
    ]);
    expect(read(taskWithTriggers([WaldeTrigger.event('on-failure', WaldeStripe.event('payment_intent.payment_failed'))])).triggers).toEqual([
      { kind: 'event', id: 'on-failure', name: 'walde.stripe.payment-intent.payment-failed' },
    ]);
  });

  it('refuses two event triggers of one task that subscribe to the same name, naming both triggers', () => {
    const error = refusalOf(taskWithTriggers([
      { [TRIGGER_BRAND]: true, kind: 'event', id: 'on-lead', event: eventDefinition('lead.created') },
      { [TRIGGER_BRAND]: true, kind: 'event', id: 'again', event: eventDefinition('lead.created') },
    ]));

    expect(error.message).toBe(
      'The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "again" with the event name "lead.created", which the trigger "on-lead" of the same task already subscribes to; the runtime routes an event to a trigger by its name.',
    );
  });

  it('refuses a WhatsApp command, which only a workflow can have, whatever the command is', () => {
    for (const command of ['order', 'Order!']) {
      expect(refusalOf(taskWithTriggers([WaldeTrigger.whatsapp(command)])).message).toBe('A whatsapp trigger starts a workflow. The task "sync-crm" cannot declare one.');
    }
  });

  it('refuses a request in a conversation, which only a workflow can have', () => {
    const trigger = WaldeTrigger.conversation('order-by-chat', { title: 'Pizza order', description: 'Orders pizzas.', input: z.object({}), timeZone: 'UTC', confirm: true });

    expect(refusalOf(taskWithTriggers([trigger])).message).toBe('A conversation trigger starts a workflow. The task "sync-crm" cannot declare one.');
  });

  it('reads the http-api trigger of an API task beside nothing else, as before, and refuses a branded trigger of another kind', () => {
    expect(read({ taskKind: 'api' }, 'contact-form').triggers).toEqual([{ kind: 'http-api', routeName: 'contact-form' }]);
    expect(read({ taskKind: 'task', triggers: [WaldeTrigger.httpApi()] }).triggers).toEqual([{ kind: 'http-api', routeName: 'sync-crm' }]);
    expect(refusalOf(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'cron' }])).message).toContain('a trigger of the unknown kind "cron"');
  });
});

// ---------------------------------------------------------------------------
// The rules of part 2 on a schedule trigger: its static input must pass the
// Task's own input schema, and a `once` schedule must lie far enough ahead
// for the deploy to create it.
// ---------------------------------------------------------------------------

const NOW = new Date('2026-12-16T09:14:02.511Z');

const readAt = (instance: unknown, now: Date): ReturnType<typeof readTaskDescriptor> =>
  readTaskDescriptor(instance, { filePath: fileOf(TASKS_DIR, 'sync-crm'), sourceKind: 'tasks', authPools: null, now: (): Date => now });

function refusalAt(instance: unknown, now: Date): WaldeConfigurationError {
  try {
    readAt(instance, now);
  } catch (error) {
    if (error instanceof WaldeConfigurationError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected the descriptor to be refused');
}

describe('readTaskDescriptor: the schedule rules of part 2', () => {
  it('accepts a static input the task\'s input schema accepts, and copies it as it is', () => {
    const schema: WaldeInputSchema<{ region: string }> = {
      safeParse: (raw) => (typeof raw === 'object' && raw !== null && 'region' in raw
        ? { success: true, data: { region: String(raw.region) } }
        : { success: false, error: { issues: [{ path: ['region'], message: 'Required' }] } }),
    };
    const descriptor = readAt(taskWithTriggers([WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes().withInput({ region: 'eu', maxBatch: '100' }))], 'sync-crm', schema), NOW);

    expect(descriptor.triggers[0]).toEqual({ kind: 'schedule', id: 'poll', schedule: { type: 'interval', every: 15, unit: 'minutes' }, input: { region: 'eu', maxBatch: '100' } });
  });

  it('refuses a static input the task\'s input schema refuses, naming the file, the trigger and the issues', () => {
    const error = refusalAt(taskWithTriggers([WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes().withInput({ olderThanDays: '30' }))], 'sync-crm', {
      safeParse: () => ({ success: false, error: { issues: [{ path: ['olderThanDays'], message: 'Expected number, received string' }] } }),
    }), NOW);

    expect(error.message).toBe('The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "poll" whose static input fails the task\'s input schema: Invalid input: olderThanDays (Expected number, received string)');
    expect(error.details).toMatchObject({ file: '/project/dev/cloud/src/tasks/sync-crm.ts', triggerKind: 'schedule', triggerId: 'poll' });
  });

  it('refuses a static input the payload-less schema of a task refuses', () => {
    expect(refusalAt(taskWithTriggers([WaldeTrigger.schedule('poll', WaldeSchedule.every(15).minutes().withInput({ region: 'eu' }))]), NOW).message)
      .toContain('declares the trigger "poll" whose static input fails the task\'s input schema: Invalid input: input (Expected no input (undefined))');
  });

  it('refuses a static input on a task that declares no input schema', () => {
    const instance = { taskKind: 'task', triggers: [{ [TRIGGER_BRAND]: true, kind: 'schedule', id: 'poll', schedule: withInput({ region: 'eu' }) }] };

    expect(refusalAt(instance, NOW).message).toBe('The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "poll" with a static input but declares no input schema to read it; a task declares `readonly inputSchema`.');
  });

  it('refuses a `once` schedule whose instant is past, or less than five minutes ahead, naming the file and the trigger', () => {
    const past = refusalAt(taskWithTriggers([WaldeTrigger.schedule('launch', WaldeSchedule.once('2026-12-16T09:00:00').inTimeZone('UTC'))]), NOW);
    expect(past.message).toBe('The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "launch", which runs once at an instant already past; update or remove it.');

    const soon = refusalAt(taskWithTriggers([WaldeTrigger.schedule('launch', WaldeSchedule.once('2026-12-16T09:18:00').inTimeZone('UTC'))]), NOW);
    expect(soon.message).toBe('The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "launch", which runs once at an instant less than five minutes ahead; update or remove it.');

    const ahead = readAt(taskWithTriggers([WaldeTrigger.schedule('launch', WaldeSchedule.once('2026-12-16T09:19:03').inTimeZone('UTC'))]), NOW);
    expect(ahead.triggers[0]).toEqual({ kind: 'schedule', id: 'launch', schedule: { type: 'once', local: '2026-12-16T09:19:03', instant: '2026-12-16T09:19:03Z', timeZone: 'UTC' } });
  });

  it('refuses a hand-written `once` whose wall time occurs twice in its zone, which no builder produces', () => {
    const twice = scheduleValue({ type: 'once', local: '2026-10-25T02:30:00', instant: '2026-10-25T00:30:00Z', timeZone: 'Europe/Rome' });

    expect(refusalAt(taskWithTriggers([{ [TRIGGER_BRAND]: true, kind: 'schedule', id: 'launch', schedule: twice }]), NOW).message)
      .toBe('The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "launch", which runs once at the wall time "2026-10-25T02:30:00" that occurs twice in "Europe/Rome"; choose another time.');
  });
});

/** Only a public Cloud API may take the raw request (#2078). */
describe('readTaskDescriptor of a task that declares WaldeInput.rawRequest()', () => {
  class UsersUserPool extends WaldeUserPool {}
  const pools = [{ name: 'users', poolClass: UsersUserPool, groups: [], default: true }];
  const file = fileOf(TASKS_DIR, 'hook');
  const SIGNED_IN = `The task file "${file}" declares WaldeInput.rawRequest(), but its auth rule is for signed-in users. A raw request is for callers outside Walde: declare readonly auth = WaldeAuth.public().`;

  class Hook extends WaldeApi<WaldeRawRequest, void> {
    readonly inputSchema = WaldeInput.rawRequest();

    async handler(): Promise<void> {}
  }
  const hookWith = (auth: unknown): Hook => Object.assign(new Hook(), { auth });
  const read = (instance: unknown, authPools: typeof pools | [] = pools): unknown =>
    readTaskDescriptor(instance, { filePath: file, sourceKind: 'tasks', authPools });

  it('reads a public one, declared or in a project without pools', () => {
    expect(read(hookWith(WaldeAuth.public()))).toMatchObject({ kind: 'api', auth: { mode: 'public' } });
    expect(read(new Hook(), [])).toMatchObject({ kind: 'api', auth: { mode: 'public' } });
  });

  it('refuses every rule for signed-in users, and the default one once a pool exists', () => {
    for (const instance of [new Hook(), hookWith(WaldeAuth.optional()), hookWith(WaldeAuth.pool(UsersUserPool))]) {
      expect(() => read(instance)).toThrow(new WaldeConfigurationError(SIGNED_IN));
    }
  });

  it('refuses a plain task', () => {
    class Plain extends WaldeTask<WaldeRawRequest, void> {
      readonly inputSchema = WaldeInput.rawRequest();
      readonly triggers = [];

      async handler(): Promise<void> {}
    }
    expect(() => read(new Plain())).toThrow(
      `The task file "${file}" declares WaldeInput.rawRequest(), but it is not a Cloud API. Only a WaldeApi receives a raw request.`,
    );
  });
});

describe('readTaskDescriptor: the runtime', () => {
  const FILE = fileOf(TASKS_DIR, 'import-prices');
  const readTask = (runtime: unknown): unknown =>
    readTaskDescriptor(Object.assign(new PlainTask(), { runtime }), { filePath: FILE, sourceKind: 'tasks', authPools: null }).runtime;
  const readApi = (runtime: unknown): unknown =>
    readTaskDescriptor(Object.assign(new ContactForm(), { runtime }), { filePath: FILE, sourceKind: 'tasks', authPools: null }).runtime;
  const DEFAULTS = { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 };

  it('answers a complete runtime whatever the task leaves out', () => {
    expect(readTask(undefined)).toEqual(DEFAULTS);
    expect(readTask(WaldeRuntime.dedicated())).toEqual(DEFAULTS);
    expect(readTask(WaldeRuntime.dedicated({ memory: 2048 }))).toEqual({ ...DEFAULTS, memoryMb: 2048 });
    expect(readTask(WaldeRuntime.dedicated({ timeout: '10m' }))).toEqual({ ...DEFAULTS, timeoutSeconds: 600 });
    expect(readTask(WaldeRuntime.dedicated({ memory: 3008, timeout: '15m' }))).toEqual({ kind: 'dedicated', memoryMb: 3008, timeoutSeconds: 900 });
  });

  it('gives two tasks that share a value the same settings, one runtime each', () => {
    const shared = WaldeRuntime.dedicated({ memory: 1024, timeout: '20s' });
    expect(readTask(shared)).toEqual(readApi(shared));
    expect(readTask(shared)).not.toBe(readApi(shared));
  });

  it.each([
    [{ kind: 'dedicated', options: { memory: 1024 } }],
    ['dedicated'],
    [null],
    [{ ...WaldeRuntime.dedicated(), kind: 'shared' }],
  ])('refuses a value no factory created: %j', (runtime) => {
    expect(() => readTask(runtime)).toThrow(new WaldeConfigurationError(
      `The task file "${FILE}" declares a "runtime" that no WaldeRuntime factory created; declare it as \`readonly runtime = WaldeRuntime.dedicated({ memory: 1024, timeout: '5m' })\`.`,
    ));
  });

  it.each([[100, '100'], [3009, '3009'], [512.5, '512.5'], ['1024', '"1024"'], [null, 'null']])('refuses the memory %j', (memory, shown) => {
    expect(() => readTask(WaldeRuntime.dedicated({ memory: memory as number }))).toThrow(new WaldeConfigurationError(
      `The task file "${FILE}" declares a runtime with memory ${shown}; memory is a whole number of megabytes from 256 to 3008.`,
    ));
  });

  it.each([['1m 30s', '"1m 30s"'], ['1w', '"1w"'], [90, '90']])('refuses the malformed timeout %j', (timeout, shown) => {
    expect(() => readTask(WaldeRuntime.dedicated({ timeout: timeout as never }))).toThrow(new WaldeConfigurationError(
      `The task file "${FILE}" declares a runtime with timeout ${shown}; a timeout is a whole number followed by s, m, h or d, such as '45s' or '10m'.`,
    ));
  });

  it.each(['0s', '901s', '16m', '1h', '1d'] as const)('refuses the timeout %s, outside 1 second to 15 minutes', (timeout) => {
    const message = `The task file "${FILE}" declares a runtime with timeout "${timeout}"; a dedicated runtime runs for 1 second to 15 minutes.`;
    expect(() => readTask(WaldeRuntime.dedicated({ timeout }))).toThrow(new WaldeConfigurationError(message));
    expect(() => readApi(WaldeRuntime.dedicated({ timeout }))).toThrow(new WaldeConfigurationError(message));
  });

  it('refuses more than 30 seconds on a task reached over HTTP, and names what to do instead', () => {
    expect(readApi(WaldeRuntime.dedicated({ timeout: '30s' }))).toEqual(DEFAULTS);
    expect(() => readApi(WaldeRuntime.dedicated({ timeout: '45s' }))).toThrow(new WaldeConfigurationError(
      `The task file "${FILE}" declares a runtime with timeout "45s", but a task reached over HTTP answers within 30 seconds; shorten the timeout, or move the long work to a task started by an event.`,
    ));
    expect(readTask(WaldeRuntime.dedicated({ timeout: '45s' }))).toEqual({ ...DEFAULTS, timeoutSeconds: 45 });
  });

  it.each(['grouped', 'pooled'] as const)('answers the name of a %s runtime with complete settings', (kind) => {
    expect(readApi(WaldeRuntime[kind]('orders'))).toEqual({ kind, name: 'orders', memoryMb: 512, timeoutSeconds: 30 });
    expect(readTask(WaldeRuntime[kind]('or-2', { memory: 1024, timeout: '5s' }))).toEqual({ kind, name: 'or-2', memoryMb: 1024, timeoutSeconds: 5 });
  });

  it.each([['Orders', '"Orders"'], ['-orders', '"-orders"'], ['orders-', '"orders-"'], ['', '""'], ['a'.repeat(61), `"${'a'.repeat(61)}"`], [7, '7']])(
    'refuses the runtime name %j', (name, shown) => {
      expect(() => readApi(WaldeRuntime.grouped(name as string))).toThrow(new WaldeConfigurationError(
        `The task file "${FILE}" declares a runtime named ${shown}; a runtime name is 1 to 60 lowercase letters, digits or dashes that never start or end with a dash.`,
      ));
    });

  it.each([
    ['schedule', WaldeTrigger.schedule('nightly', WaldeSchedule.every(1).hours())],
    ['event', WaldeTrigger.event('on-lead', eventDefinition('lead.created') as never)],
  ])('refuses a shared runtime on a task a %s trigger starts', (triggerKind, trigger) => {
    const instance = Object.assign(new PlainTask(), { triggers: [trigger], runtime: WaldeRuntime.pooled('orders') });
    expect(() => readTaskDescriptor(instance, { filePath: FILE, sourceKind: 'tasks', authPools: null })).toThrow(new WaldeConfigurationError(
      `The task file "${FILE}" declares the pooled runtime "orders" and a ${triggerKind} trigger; a task started by a schedule or an event cannot share a Lambda. Use WaldeRuntime.dedicated(), or move the shared work to a task of its own.`,
    ));
  });

  it('applies the memory and timeout rules of a dedicated runtime to a shared one, naming its kind', () => {
    expect(() => readApi(WaldeRuntime.grouped('orders', { memory: 100 }))).toThrow('declares a runtime with memory 100; memory is a whole number of megabytes from 256 to 3008.');
    expect(() => readApi(WaldeRuntime.grouped('orders', { timeout: '1h' }))).toThrow('declares a runtime with timeout "1h"; a grouped runtime runs for 1 second to 15 minutes.');
    expect(() => readApi(WaldeRuntime.pooled('orders', { timeout: '45s' }))).toThrow('declares a runtime with timeout "45s", but a task reached over HTTP answers within 30 seconds;');
  });
});

describe('readTaskDescriptor: a job', () => {
  const FILE = fileOf(TASKS_DIR, 'export-orders');
  const read = (options: unknown, members: Record<string, unknown> = {}): CloudTaskDescriptor =>
    readTaskDescriptor(Object.assign(new PlainTask(), { triggers: undefined, ...members, runtime: WaldeRuntime.job(options as never) }), { filePath: FILE, sourceKind: 'tasks', authPools: null });
  const refusal = (message: string): WaldeConfigurationError => new WaldeConfigurationError(`The task file "${FILE}" ${message}`);

  it.each(Object.keys(CONTAINER_SIZES))('reads the size %s with the defaults, and no trigger', (size) => {
    expect(read({ size })).toMatchObject({ triggers: [], runtime: { kind: 'job', size, timeoutSeconds: 3_600, diskGb: 20 } });
  });

  it('reads every option', () => {
    expect(read({ size: 'r1.4xlarge', timeout: '10d', disk: 200 }).runtime).toEqual({ kind: 'job', size: 'r1.4xlarge', timeoutSeconds: 864_000, diskGb: 200 });
  });

  it.each([['m1.small', '"m1.small"'], ['toString', '"toString"'], [undefined, 'undefined'], [4, '4']])('refuses the size %j', (size, shown) => {
    expect(() => read({ size })).toThrow(refusal(`declares a job with size ${shown}; use c1, m1 or r1 with medium, large, xlarge, 2xlarge or 4xlarge, such as 'm1.large'.`));
  });

  it.each([['0s', '"0s"'], ['1.5h', '"1.5h"'], ['36501d', '"36501d"'], [`${'9'.repeat(400)}d`, `"${'9'.repeat(400)}d"`], [60, '60'], [null, 'null']])('refuses the timeout %j', (timeout, shown) => {
    expect(() => read({ size: 'm1.large', timeout })).toThrow(refusal(`declares a job with timeout ${shown}; a timeout is a whole number followed by s, m, h or d, such as '90m' or '2h'.`));
  });

  it.each([[19, '19'], [201, '201'], [20.5, '20.5'], ['50', '"50"'], [null, 'null']])('refuses the disk %j', (disk, shown) => {
    expect(() => read({ size: 'm1.large', disk })).toThrow(refusal(`declares a job with disk ${shown}; disk is a whole number of GB from 20 to 200.`));
  });

  it('refuses a Cloud API', () => {
    expect(() => readTaskDescriptor(Object.assign(new ContactForm(), { runtime: WaldeRuntime.job({ size: 'c1.medium' }) }), { filePath: FILE, sourceKind: 'tasks', authPools: null }))
      .toThrow(refusal('declares a job, but a Cloud API answers its caller within 30 seconds; start the job from a workflow.'));
  });

  it('reads a job with a schedule and an event trigger', () => {
    const triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.every(1).hours()), WaldeTrigger.event('on-lead', eventDefinition('lead.created') as never)];
    const descriptor = read({ size: 'c1.medium' }, { triggers });
    expect(descriptor.triggers.map((trigger) => [trigger.kind, 'id' in trigger ? trigger.id : null])).toEqual([['schedule', 'nightly'], ['event', 'on-lead']]);
    expect(descriptor.runtime).toMatchObject({ kind: 'job', size: 'c1.medium' });
  });
});

describe('readTaskDescriptor: a container pool', () => {
  const FILE = fileOf(TASKS_DIR, 'draft-reply');
  const read = (options: unknown, name = 'shared', members: Record<string, unknown> = {}): CloudTaskDescriptor =>
    readTaskDescriptor(Object.assign(new PlainTask(), { triggers: undefined, ...members, runtime: WaldeRuntime.containerPool(name, options as never) }), { filePath: FILE, sourceKind: 'tasks', authPools: null });
  const refusal = (message: string): WaldeConfigurationError => new WaldeConfigurationError(`The task file "${FILE}" declares a container pool ${message}`);

  it.each(Object.keys(CONTAINER_SIZES))('reads the size %s with the defaults, which every size has the memory for', (size) => {
    expect(read({ size })).toMatchObject({
      triggers: [],
      runtime: { kind: 'container-pool', name: 'shared', size, timeoutSeconds: 3_600, diskGb: 20, runsPerContainer: 10, maxContainers: 5, minWarm: 0, idleTimeoutSeconds: 600 },
    });
  });

  it('reads every option', () => {
    expect(read({ size: 'r1.medium', runsPerContainer: 40, maxContainers: 50, minWarm: 50, idleTimeout: '24h', timeout: '3d', disk: 200 }).runtime).toEqual({
      kind: 'container-pool', name: 'shared', size: 'r1.medium', timeoutSeconds: 259_200, diskGb: 200, runsPerContainer: 40, maxContainers: 50, minWarm: 50, idleTimeoutSeconds: 86_400,
    });
  });

  it.each([
    [{ size: 'm1.small' }, 'with size "m1.small"; use c1, m1 or r1 with medium, large, xlarge, 2xlarge or 4xlarge, such as \'m1.large\'.'],
    [{ size: 'm1.medium', timeout: 'soon' }, 'with timeout "soon"; a timeout is a whole number followed by s, m, h or d, such as \'90m\' or \'2h\'.'],
    [{ size: 'm1.medium', disk: 19 }, 'with disk 19; disk is a whole number of GB from 20 to 200.'],
    [{ size: 'm1.medium', runsPerContainer: 0 }, 'with runsPerContainer 0; use a whole number from 1 to 100.'],
    [{ size: 'r1.4xlarge', runsPerContainer: 101 }, 'with runsPerContainer 101; use a whole number from 1 to 100.'],
    [{ size: 'm1.medium', runsPerContainer: '20' }, 'with runsPerContainer "20"; use a whole number from 1 to 100.'],
    [{ size: 'c1.medium', runsPerContainer: 13 }, 'with 13 runs in c1.medium, which leaves 157 MB for each run; a run needs at least 170 MB. Use at most 12 runs, or a larger size.'],
    [{ size: 'm1.medium', maxContainers: 51 }, 'with maxContainers 51; use a whole number from 1 to 50.'],
    [{ size: 'm1.medium', maxContainers: 2, minWarm: 3 }, 'with minWarm 3; use a whole number from 0 to maxContainers (2).'],
    [{ size: 'm1.medium', minWarm: -1 }, 'with minWarm -1; use a whole number from 0 to maxContainers (5).'],
    [{ size: 'm1.medium', idleTimeout: '59s' }, 'with idleTimeout "59s"; use 1 minute to 24 hours, such as \'10m\'.'],
    [{ size: 'm1.medium', idleTimeout: '2d' }, 'with idleTimeout "2d"; use 1 minute to 24 hours, such as \'10m\'.'],
  ])('refuses %j', (options, message) => {
    expect(() => read(options)).toThrow(refusal(message));
  });

  it('refuses a name that is not valid, and a Cloud API', () => {
    expect(() => read({ size: 'm1.medium' }, 'Shared')).toThrow('declares a runtime named "Shared"; a runtime name is 1 to 60 lowercase letters');
    expect(() => readTaskDescriptor(Object.assign(new ContactForm(), { runtime: WaldeRuntime.containerPool('shared', { size: 'm1.medium' }) }), { filePath: FILE, sourceKind: 'tasks', authPools: null }))
      .toThrow(refusal(', but a Cloud API answers its caller within 30 seconds; start the task from a workflow.').message.replace('pool ,', 'pool,'));
  });

  it('accepts a schedule and an event trigger, unlike a shared Lambda', () => {
    const triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.every(1).hours()), WaldeTrigger.event('on-lead', eventDefinition('lead.created') as never)];
    expect(read({ size: 'm1.medium' }, 'shared', { triggers }).triggers.map((trigger) => trigger.kind)).toEqual(['schedule', 'event']);
  });
});
