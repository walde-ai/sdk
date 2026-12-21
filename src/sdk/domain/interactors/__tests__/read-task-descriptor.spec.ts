import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeEnv } from '@/sdk/domain/entities/environment';
import { WaldeStore } from '@/sdk/domain/entities/store';
import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput, type WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import { SCHEDULE_BRAND, TRIGGER_BRAND, WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { EVENT_BRAND } from '@/sdk/domain/entities/walde-event';
import type { WaldeTrigger as WaldeTriggerDescriptor } from '@/sdk/domain/entities/task-trigger';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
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
    });
  });

  it('reads a plain WaldeTask as kind task with the triggers it declares — none here', () => {
    const descriptor = readTaskDescriptor(new PlainTask(), { filePath: fileOf(TASKS_DIR, 'daily-digest'), sourceKind: 'tasks', authPools: null });

    expect(descriptor).toMatchObject({ name: 'daily-digest', kind: 'task', triggers: [] });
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

  it('refuses two event triggers of one task that subscribe to the same name, naming both triggers', () => {
    const error = refusalOf(taskWithTriggers([
      { [TRIGGER_BRAND]: true, kind: 'event', id: 'on-lead', event: eventDefinition('lead.created') },
      { [TRIGGER_BRAND]: true, kind: 'event', id: 'again', event: eventDefinition('lead.created') },
    ]));

    expect(error.message).toBe(
      'The task file "/project/dev/cloud/src/tasks/sync-crm.ts" declares the trigger "again" with the event name "lead.created", which the trigger "on-lead" of the same task already subscribes to; the runtime routes an event to a trigger by its name.',
    );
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
