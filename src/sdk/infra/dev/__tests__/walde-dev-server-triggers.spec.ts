import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';
import { buildLocalScheduleTickRecord, LOCAL_SITE_ID, localScheduleQueueArn } from '../local-trigger-record';
import { taskLambdaHash8 } from '@/sdk/infra/adapters/task-lambda-name';
import { triggerOutcomeDocumentOf, triggerRunExitCodeOf } from '@/sdk/domain/entities/trigger-run';
import { EVENT_ENVELOPE_VERSION, SCHEDULE_TICK_OP } from '@/sdk/domain/entities/walde-cloud-event';
import { freePort } from './free-port';

/** The SDK's public entry, by absolute path: a task file outside the package imports it from here. */
const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

/**
 * The local triggers of `walde dev` (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 2): the startup lines,
 * the record the trigger route builds, the outcome document it answers, and
 * the dead-letter file a refusal goes to. A schedule never fires by itself
 * here: the route is the only delivery.
 */
describe('WaldeDevServer: the local triggers', () => {
  let root: string;
  let cloud: string;
  let server: WaldeDevServer | null = null;
  let port: number;
  const lines: string[] = [];

  /** A task file: the class declares the triggers given and appends what its handler saw to `<root>/ran/<name>.log`. */
  function writeTask(name: string, className: string, body: string): void {
    fs.mkdirSync(path.join(cloud, 'src/tasks'), { recursive: true });
    const source = [
      `import * as fs from 'node:fs';`,
      `import * as path from 'node:path';`,
      `import { WaldeInput, WaldeSchedule, WaldeTask, WaldeTrigger } from '${SDK_ENTRY}';`,
      `import type { ScheduleTriggerSource } from '${SDK_ENTRY}';`,
      body.replace(/__CLASS__/g, className).replace(/__LOG__/g, path.join(root, 'ran', `${name}.log`)),
      '',
    ].join('\n');
    fs.writeFileSync(path.join(cloud, 'src/tasks', `${name}.ts`), source);
  }

  const DIGEST = `
export class __CLASS__ extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome'))];

  async handler(): Promise<void> {
    const source = this.context.event.source;
    fs.mkdirSync(path.dirname('__LOG__'), { recursive: true });
    fs.appendFileSync('__LOG__', JSON.stringify({ triggerId: source.triggerId, scheduledTime: source.scheduledTime, delivery: source.delivery, input: source.input, id: this.context.event.id, task: this.context.execution.taskName }) + '\\n');
  }
}`;

  const RETENTION = `
const schema = {
  safeParse: (raw: unknown) => {
    const days = (raw as { olderThanDays?: unknown } | undefined)?.olderThanDays;
    return typeof days === 'number'
      ? { success: true as const, data: raw }
      : { success: false as const, error: { issues: [{ path: ['olderThanDays'], message: 'Expected number, received string' }] } };
  },
};

export class __CLASS__ extends WaldeTask<{ olderThanDays: number }, void, ScheduleTriggerSource<{ olderThanDays: number }>> {
  readonly inputSchema = schema;
  readonly triggers = [WaldeTrigger.schedule('purge', WaldeSchedule.every(15).minutes().withInput({ olderThanDays: 30 }))];

  async handler(input: { olderThanDays: number }): Promise<void> {
    fs.mkdirSync(path.dirname('__LOG__'), { recursive: true });
    fs.appendFileSync('__LOG__', JSON.stringify({ days: input.olderThanDays, fromSource: this.context.event.source.input.olderThanDays }) + '\\n');
  }
}`;

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => {
      lines.push(line);
    });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-triggers-'));
    cloud = path.join(root, 'dev/cloud');
    fs.mkdirSync(path.join(cloud, 'src'), { recursive: true });
    writeTask('nightly-digest', 'NightlyDigest', DIGEST);
    writeTask('data-retention', 'DataRetention', RETENTION);
    port = await freePort();
  });

  afterEach(async () => {
    if (server !== null) {
      await server.stop();
      server = null;
    }
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function start(): WaldeDevServer {
    server = new WaldeDevServer({
      tasksDirectories: [path.join(cloud, 'src/tasks')],
      storesDirectory: path.join(cloud, 'src/stores'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
      port,
    });
    return server;
  }

  const post = async (taskName: string, triggerId: string, body?: string): Promise<{ status: number; document: Record<string, unknown> }> => {
    const response = await fetch(`http://127.0.0.1:${port}/_walde/dev/triggers/${taskName}/${triggerId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body } : {}),
    });
    return { status: response.status, document: await response.json() as Record<string, unknown> };
  };

  it('lists every trigger at startup with the command that delivers it, and never fires one by itself', async () => {
    await start().start();

    expect(lines).toContain('Local trigger: nightly-digest/nightly  schedule  every day at 08:00 Europe/Rome  (run: walde task run nightly-digest --trigger nightly)');
    expect(lines).toContain('Local trigger: data-retention/purge  schedule  every 15 minutes  (run: walde task run data-retention --trigger purge)');
    expect(lines).toContain('Local triggers do not run by themselves; walde task run delivers through this server.');
    expect(fs.existsSync(path.join(root, 'ran'))).toBe(false);
  });

  it('delivers a tick through the real runtime: the handler reads the trigger id, the scheduled time and the first delivery, and the route answers the outcome', async () => {
    await start().start();

    const { status, document } = await post('nightly-digest', 'nightly');

    expect(status).toBe(200);
    expect(document).toEqual({ task: 'nightly-digest', triggerId: 'nightly', triggerKind: 'schedule', outcome: { kind: 'succeeded', durationMs: expect.any(Number) } });
    expect('deadLetter' in document).toBe(false);
    const ran = JSON.parse(fs.readFileSync(path.join(root, 'ran/nightly-digest.log'), 'utf8'));
    // The static input was `undefined`: JSON drops it, as the envelope carries no `data`.
    expect(ran).toMatchObject({ triggerId: 'nightly', delivery: 1, task: 'nightly-digest' });
    expect('input' in ran).toBe(false);
    expect(new Date(ran.scheduledTime).toString()).not.toBe('Invalid Date');
    expect(lines.some((line) => line.startsWith('Local trigger run: nightly-digest/nightly (schedule): succeeded in '))).toBe(true);
  });

  it('delivers the schedule\'s static input unless a body replaces it, and dead-letters a body the Task refuses', async () => {
    await start().start();

    const own = await post('data-retention', 'purge');
    expect(own.document).toMatchObject({ outcome: { kind: 'succeeded' } });
    expect(fs.readFileSync(path.join(root, 'ran/data-retention.log'), 'utf8').trim()).toBe(JSON.stringify({ days: 30, fromSource: 30 }));

    const replaced = await post('data-retention', 'purge', JSON.stringify({ olderThanDays: 7 }));
    expect(replaced.status).toBe(200);
    expect(fs.readFileSync(path.join(root, 'ran/data-retention.log'), 'utf8').trim().split('\n')[1]).toBe(JSON.stringify({ days: 7, fromSource: 7 }));

    const refused = await post('data-retention', 'purge', JSON.stringify({ olderThanDays: '30' }));
    expect(refused.status).toBe(200);
    expect(refused.document).toMatchObject({
      task: 'data-retention',
      triggerId: 'purge',
      outcome: { kind: 'rejected', reason: 'invalid-input', message: 'Invalid input: olderThanDays (Expected number, received string)' },
    });
    const deadLetter = path.join(cloud, '.walde/dead-letters/data-retention/purge.jsonl');
    expect(refused.document.deadLetter).toBe(deadLetter);
    const letters = fs.readFileSync(deadLetter, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    expect(letters).toHaveLength(1);
    expect(letters[0]).toMatchObject({
      task: 'data-retention',
      triggerId: 'purge',
      rejection: 'invalid-input',
      message: 'Invalid input: olderThanDays (Expected number, received string)',
    });
    expect(JSON.parse(letters[0].body).data).toEqual({ olderThanDays: '30' });
    expect(fs.readFileSync(path.join(root, 'ran/data-retention.log'), 'utf8').trim().split('\n')).toHaveLength(2);
    expect(triggerRunExitCodeOf(refused.document.outcome as never)).toBe(1);
  });

  it('refuses a task or a trigger the workspace does not declare, naming what it does', async () => {
    await start().start();

    const unknownTask = await post('oops', 'schedule');
    expect(unknownTask.status).toBe(404);
    expect(unknownTask.document).toEqual({
      code: 'unknown-task',
      error: 'Task "oops" declares no trigger walde dev delivers. Tasks with triggers here: data-retention, nightly-digest.',
    });

    const unknownTrigger = await post('nightly-digest', 'dawn');
    expect(unknownTrigger.status).toBe(404);
    expect(unknownTrigger.document).toEqual({ code: 'unknown-trigger', error: 'Task "nightly-digest" declares no trigger "dawn". Its triggers: nightly.' });

    const notJson = await fetch(`http://127.0.0.1:${port}/_walde/dev/triggers/nightly-digest/nightly`, { method: 'POST', body: '{nope' });
    expect(notJson.status).toBe(400);

    const get = await fetch(`http://127.0.0.1:${port}/_walde/dev/triggers/nightly-digest/nightly`);
    expect(get.status).toBe(404);
  });

  it('ends a run at the timeout of the task\'s runtime and answers the failure', async () => {
    writeTask('import-prices', 'ImportPrices', `
import { WaldeRuntime } from '${SDK_ENTRY}';
export class __CLASS__ extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly runtime = WaldeRuntime.dedicated({ timeout: '1s' });
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('02:00').inTimeZone('Europe/Rome'))];
  async handler(): Promise<void> {
    await new Promise(() => undefined);
  }
}`);
    await start().start();

    const { status, document } = await post('import-prices', 'nightly');

    expect(status).toBe(200);
    expect(document.outcome).toMatchObject({ kind: 'failed', message: 'Task timed out after 1 second; the handler may still be running' });
    expect(lines).toContain('Local trigger run: import-prices/nightly (schedule): failed: Task timed out after 1 second; the handler may still be running');
  });

  it('runs a job in its own process, with its timeout, and mounts none without a trigger', async () => {
    const job = (input: { readonly triggers: string; readonly body: string }): string => `
import { WaldeRuntime } from '${SDK_ENTRY}';
export class __CLASS__ extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly runtime = WaldeRuntime.job({ size: 'c1.medium', timeout: '1s' });
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [${input.triggers}];
  async handler(): Promise<void> {
    ${input.body}
  }
}`;
    const nightly = `WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('02:00').inTimeZone('Europe/Rome'))`;
    writeTask('export-orders', 'ExportOrders', job({
      triggers: nightly,
      body: `fs.mkdirSync(path.dirname('__LOG__'), { recursive: true }); fs.appendFileSync('__LOG__', String(this.context.event.source.delivery));`,
    }));
    writeTask('endless-export', 'EndlessExport', job({ triggers: nightly, body: 'await new Promise(() => undefined);' }));
    writeTask('resize-images', 'ResizeImages', job({ triggers: '', body: '' }));
    await start().start();

    expect(lines).toContain('Local trigger: export-orders/nightly  schedule  every day at 02:00 Europe/Rome  (run: walde task run export-orders --trigger nightly)');
    expect(lines.filter((line) => line.startsWith('Local job: '))).toEqual([expect.stringContaining('Local job: resize-images has no trigger and runs only as a step of a workflow')]);
    expect((await post('export-orders', 'nightly')).document.outcome).toEqual({ kind: 'succeeded', durationMs: expect.any(Number) });
    expect(fs.readFileSync(path.join(root, 'ran/export-orders.log'), 'utf8')).toBe('1');
    expect((await post('endless-export', 'nightly')).document.outcome).toMatchObject({ kind: 'failed', message: 'Task timed out after 1 second; the handler may still be running' });
    expect((await post('resize-images', 'nightly')).status).toBe(404);
  });

  it('refuses to start when a task declares a runtime the push refuses, with the push\'s message', async () => {
    writeTask('import-prices', 'ImportPrices', `
import { WaldeRuntime } from '${SDK_ENTRY}';
export class __CLASS__ extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly runtime = WaldeRuntime.dedicated({ timeout: '1h' });
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('02:00').inTimeZone('Europe/Rome'))];
  async handler(): Promise<void> {}
}`);
    const failing = start();

    await expect(failing.start()).rejects.toThrow(/The task file ".*import-prices\.ts" declares a runtime with timeout "1h"; a dedicated runtime runs for 1 second to 15 minutes\./);
  });

  it('refuses to start when two triggers of one task share an id, with the push\'s message', async () => {
    writeTask('twice', 'Twice', `
export class __CLASS__ extends WaldeTask<undefined, void, ScheduleTriggerSource> {
  readonly inputSchema = WaldeInput.none();
  readonly triggers = [
    WaldeTrigger.schedule('same', WaldeSchedule.daily().at('08:00').inTimeZone('UTC')),
    WaldeTrigger.schedule('same', WaldeSchedule.every(1).hours()),
  ];
  async handler(): Promise<void> {}
}`);
    const failing = start();

    await expect(failing.start()).rejects.toThrow(/The task file ".*twice\.ts" declares the trigger id "same" more than once; two triggers of one task never share an id\./);
  });
});

describe('the record of a local schedule tick', () => {
  it('names the schedule queue of the task, derived from the task name as the bundle builder does, with the trigger id as message group', () => {
    const now = new Date('2026-12-16T07:00:00.123Z');
    const event = buildLocalScheduleTickRecord({ taskName: 'nightly-digest', triggerId: 'nightly', data: { region: 'eu' }, now });
    const [record] = event.Records;

    expect(record.eventSource).toBe('aws:sqs');
    expect(record.eventSourceARN).toBe(`arn:aws:sqs:local:000000000000:${LOCAL_SITE_ID}-${taskLambdaHash8('nightly-digest')}-schedules.fifo`);
    expect(localScheduleQueueArn('nightly-digest')).toBe(record.eventSourceARN);
    expect(record.attributes).toMatchObject({ MessageGroupId: 'nightly', ApproximateReceiveCount: '1', SentTimestamp: String(now.getTime()) });
    const envelope = JSON.parse(record.body);
    expect(envelope).toMatchObject({ version: EVENT_ENVELOPE_VERSION, op: SCHEDULE_TICK_OP, target: `site:${LOCAL_SITE_ID}`, source: 'nightly', time: '2026-12-16T07:00:00.123Z', data: { region: 'eu' } });
    expect(typeof envelope.id).toBe('string');
  });

  it('carries no data when the schedule carries no static input', () => {
    const [record] = buildLocalScheduleTickRecord({ taskName: 't', triggerId: 's', now: new Date(0) }).Records;

    expect(JSON.parse(record.body)).not.toHaveProperty('data');
  });
});

describe('the outcome document of a trigger run', () => {
  it('replaces the error with the message and keeps the rest of the outcome', () => {
    expect(triggerOutcomeDocumentOf({ kind: 'succeeded', output: undefined, durationMs: 12 })).toEqual({ kind: 'succeeded', durationMs: 12 });
    expect(triggerOutcomeDocumentOf({ kind: 'succeeded', output: { a: 1 }, durationMs: 12 })).toEqual({ kind: 'succeeded', durationMs: 12, output: { a: 1 } });
    expect(triggerOutcomeDocumentOf({ kind: 'failed', error: new Error('boom'), message: 'boom', durationMs: 3 })).toEqual({ kind: 'failed', message: 'boom', durationMs: 3 });
    expect(triggerOutcomeDocumentOf({ kind: 'misconfigured', reason: 'invalid-environment', message: 'no key', error: new Error('no key') })).toEqual({ kind: 'misconfigured', reason: 'invalid-environment', message: 'no key' });
    expect(triggerOutcomeDocumentOf({ kind: 'rejected', reason: 'invalid-input', message: 'Invalid input', issues: [{ path: ['a'], message: 'x' }] }))
      .toEqual({ kind: 'rejected', reason: 'invalid-input', message: 'Invalid input', issues: [{ path: ['a'], message: 'x' }] });
    expect(triggerRunExitCodeOf({ kind: 'succeeded', durationMs: 1 })).toBe(0);
    expect(triggerRunExitCodeOf({ kind: 'forbidden', message: 'no' })).toBe(1);
  });
});
