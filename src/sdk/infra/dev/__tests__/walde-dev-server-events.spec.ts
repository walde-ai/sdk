import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';
import { buildLocalApplicationEventEnvelope, buildLocalEventDeliveryRecord, localEventQueueArn, LOCAL_SITE_ID } from '../local-trigger-record';
import { taskLambdaHash8 } from '@/sdk/infra/adapters/task-lambda-name';
import { EVENT_ENVELOPE_VERSION, SITE_TARGET_PREFIX } from '@/sdk/domain/entities/walde-cloud-event';
import { freePort } from './free-port';

/** The SDK's public entry, by absolute path: a task file outside the package imports it from here. */
const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

/**
 * The local events of `walde dev` (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 3): the startup lines,
 * the relay of an event a handler publishes to the tasks that subscribe to
 * it, the event route `walde event emit` posts to, and the trigger route on
 * an event trigger. Nothing is deployed here: the dev server's dispatcher is
 * the site's topic and its subscriptions.
 */
describe('WaldeDevServer: the local events', () => {
  let root: string;
  let cloud: string;
  let server: WaldeDevServer | null = null;
  let port: number;
  const lines: string[] = [];

  // The first load of the SDK's entry takes seconds, and belongs to no test.
  beforeAll(async () => {
    await import(SDK_ENTRY);
  }, 60_000);

  /** A file under `dev/cloud/src`, as a project writes it. */
  function write(relativePath: string, source: string): void {
    const filePath = path.join(cloud, 'src', relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, source);
  }

  /** The imports every task file of the project starts with. */
  const HEADER = [
    `import * as fs from 'node:fs';`,
    `import * as path from 'node:path';`,
    `import { WaldeApi, WaldeEvent, WaldeTask, WaldeTrigger } from '${SDK_ENTRY}';`,
    `import type { EventTriggerSource } from '${SDK_ENTRY}';`,
  ].join('\n');

  /** The definition file of the Surfaces, reduced to a structural schema so the temporary project needs no zod. */
  const LEAD_CREATED_CONTRACT = `
import { WaldeEvent } from '${SDK_ENTRY}';

export const LeadCreatedPayloadSchema = {
  safeParse: (raw: unknown) => {
    const leadId = (raw as { leadId?: unknown } | undefined)?.leadId;
    return typeof leadId === 'string' && leadId.length > 0
      ? { success: true as const, data: { leadId } }
      : { success: false as const, error: { issues: [{ path: ['leadId'], message: 'Invalid input: expected string, received number' }] } };
  },
};
export type LeadCreatedPayload = { leadId: string };
export const LeadCreated = WaldeEvent.define({ name: 'lead.created', payload: LeadCreatedPayloadSchema });
`;

  /** The subscriber of the Surfaces: a Task with one event trigger, which appends what its handler read to its log. */
  const SYNC_CRM = `
${HEADER}
import { LeadCreated, LeadCreatedPayloadSchema } from '../contracts/lead-created.ts';
import type { LeadCreatedPayload } from '../contracts/lead-created.ts';

export class SyncCrm extends WaldeTask<LeadCreatedPayload, void, EventTriggerSource<LeadCreatedPayload>> {
  readonly inputSchema = LeadCreatedPayloadSchema;
  readonly triggers = [WaldeTrigger.event('on-lead', LeadCreated)];

  async handler(input: LeadCreatedPayload): Promise<void> {
    const source = this.context.event.source;
    fs.mkdirSync(path.dirname('__LOG__'), { recursive: true });
    fs.appendFileSync('__LOG__', JSON.stringify({ leadId: source.input.leadId, input, triggerId: source.triggerId, name: source.name, eventId: source.eventId, publisher: source.publisher, publishedAt: source.publishedAt, delivery: source.delivery, task: this.context.execution.taskName, id: this.context.event.id }) + '\\n');
  }
}`;

  /** An API that publishes the event from its handler, as the Surfaces show. */
  const SUBMIT_LEAD = `
${HEADER}
import { LeadCreated } from '../contracts/lead-created.ts';

export class SubmitLead extends WaldeApi<{ email: string }, { published: boolean }> {
  readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as { email: string } }) };

  async handler(input: { email: string }): Promise<{ published: boolean }> {
    const published = await this.context.cloud.events().emit(LeadCreated, { leadId: input.email }).resolve();
    return { published: published.isOk() };
  }
}`;

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => {
      lines.push(line);
    });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-events-'));
    cloud = path.join(root, 'dev/cloud');
    fs.mkdirSync(path.join(cloud, 'src/tasks'), { recursive: true });
    write('contracts/lead-created.ts', LEAD_CREATED_CONTRACT);
    write('tasks/sync-crm.ts', SYNC_CRM.replace(/__LOG__/g, path.join(root, 'ran/sync-crm.log')));
    write('tasks/submit-lead.ts', SUBMIT_LEAD.replace("import { LeadCreatedPayloadSchema }", "import { LeadCreated, LeadCreatedPayloadSchema }").replace("emit({ name: 'lead.created', payload: LeadCreatedPayloadSchema }, { leadId: input.email })", "emit(LeadCreated, { leadId: input.email })").replace(`${HEADER}\n`, `${HEADER}\nimport { LeadCreated } from '../contracts/lead-created.ts';\n`));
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

  const emit = async (name: string, body?: string): Promise<{ status: number; document: Record<string, unknown> }> => {
    const response = await fetch(`http://127.0.0.1:${port}/_walde/dev/events/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body } : {}),
    });
    return { status: response.status, document: await response.json() as Record<string, unknown> };
  };

  const ran = (): unknown[] => fs.readFileSync(path.join(root, 'ran/sync-crm.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));

  it('lists an event trigger at startup with the command that emits it, and states how events are delivered', async () => {
    await start().start();

    expect(lines).toContain('Local trigger: sync-crm/on-lead  event  lead.created  (emit: walde event emit lead.created --data \'{…}\')');
    expect(lines).toContain('Local events: this.context.cloud.events().emit(...) and walde event emit deliver to the subscribed tasks of this process.');
    expect(fs.existsSync(path.join(root, 'ran'))).toBe(false);
  });

  it('delivers an emitted event through the real runtime: the handler reads the resolved trigger and the publication, and the route answers the deliveries', async () => {
    await start().start();

    const { status, document } = await emit('lead.created', JSON.stringify({ leadId: 'l-1' }));

    expect(status).toBe(200);
    expect(document).toEqual({
      eventId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      delivered: [{ task: 'sync-crm', triggerId: 'on-lead', outcome: { kind: 'succeeded', durationMs: expect.any(Number) } }],
    });
    const [seen] = ran() as Array<Record<string, unknown>>;
    expect(seen).toMatchObject({
      leadId: 'l-1',
      input: { leadId: 'l-1' },
      triggerId: 'on-lead',
      name: 'lead.created',
      eventId: document.eventId,
      publisher: 'cli',
      delivery: 1,
      task: 'sync-crm',
      id: document.eventId,
    });
    expect(new Date(seen.publishedAt as string).toString()).not.toBe('Invalid Date');
    expect(lines).toContain(`[event] lead.created ${document.eventId} published by cli`);
    expect(lines.some((line) => line.startsWith(`[event] lead.created -> sync-crm/on-lead succeeded (`))).toBe(true);
  });

  it('delivers an event to a job as to any other subscriber', async () => {
    write('tasks/sync-crm.ts', SYNC_CRM
      .replace(/__LOG__/g, path.join(root, 'ran/sync-crm.log'))
      .replace(HEADER, `${HEADER}\nimport { WaldeRuntime } from '${SDK_ENTRY}';`)
      .replace('  readonly inputSchema', "  readonly runtime = WaldeRuntime.job({ size: 'c1.medium', timeout: '1h' });\n  readonly inputSchema"));
    await start().start();

    const { status, document } = await emit('lead.created', JSON.stringify({ leadId: 'l-1' }));

    expect(status).toBe(200);
    expect(document).toMatchObject({ delivered: [{ task: 'sync-crm', outcome: { kind: 'succeeded' } }] });
    expect(ran()).toEqual([expect.objectContaining({ leadId: 'l-1', triggerId: 'on-lead', delivery: 1, task: 'sync-crm' })]);
  });

  it('relays an event a handler publishes in process to the subscribed tasks, and the publish succeeds whatever a subscriber does', async () => {
    await start().start();

    const response = await fetch(`http://127.0.0.1:${port}/_walde/api/submit-lead`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'l-2' }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ payload: { published: true } });
    expect(ran()).toHaveLength(1);
    expect((ran()[0] as Record<string, unknown>).leadId).toBe('l-2');
    expect((ran()[0] as Record<string, unknown>).publisher).toBe('submit-lead');
    const published = lines.find((line) => /^\[event\] lead\.created [0-9a-f-]{36} published by submit-lead$/.test(line));
    expect(published).toBeDefined();
    expect(lines.some((line) => line.startsWith('[event] lead.created -> sync-crm/on-lead succeeded (') || line.startsWith('[event] lead.created -> sync-crm/on-lead rejected: '))).toBe(true);
  });

  it('refuses a name nothing subscribes to, naming what the workspace subscribes to, and a body that is not a JSON object', async () => {
    await start().start();

    const unknown = await emit('lead.creted', JSON.stringify({ leadId: 'l-1' }));
    expect(unknown.status).toBe(404);
    expect(unknown.document).toEqual({ code: 'unknown-event', error: 'No task subscribes to lead.creted. Subscribed events: lead.created.' });

    const notJson = await emit('lead.created', '{nope');
    expect(notJson.status).toBe(400);
    expect(notJson.document.code).toBe('invalid-body');

    const array = await emit('lead.created', '[1]');
    expect(array.status).toBe(400);
    expect(array.document.code).toBe('invalid-body');

    const empty = await emit('lead.created');
    expect(empty.status).toBe(400);

    const get = await fetch(`http://127.0.0.1:${port}/_walde/dev/events/lead.created`);
    expect(get.status).toBe(404);
    expect(fs.existsSync(path.join(root, 'ran'))).toBe(false);
  });

  it('dead-letters a payload the subscriber refuses, and answers the refusal as that delivery', async () => {
    await start().start();

    const { status, document } = await emit('lead.created', JSON.stringify({ leadId: 7 }));

    expect(status).toBe(200);
    expect(document.delivered).toEqual([{
      task: 'sync-crm',
      triggerId: 'on-lead',
      outcome: {
        kind: 'rejected',
        reason: 'invalid-input',
        message: 'Invalid input: leadId (Invalid input: expected string, received number)',
        issues: [{ path: ['leadId'], message: 'Invalid input: expected string, received number' }],
      },
      // As a trigger run's: the path as the developer reads it, relative to the working directory when it lies inside it.
      deadLetter: path.join(cloud, '.walde/dead-letters/sync-crm/on-lead.jsonl'),
    }]);
    const deadLetter = path.join(cloud, '.walde/dead-letters/sync-crm/on-lead.jsonl');
    const letters = fs.readFileSync(deadLetter, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    expect(letters).toHaveLength(1);
    expect(letters[0]).toMatchObject({ task: 'sync-crm', triggerId: 'on-lead', rejection: 'invalid-input' });
    expect(JSON.parse(letters[0].body)).toMatchObject({ op: 'lead.created', data: { leadId: 7 }, source: 'cli' });
    expect(fs.existsSync(path.join(root, 'ran'))).toBe(false);
  });

  it('delivers a message of a WhatsApp customer to the task that subscribes to it, and refuses one with a member missing', async () => {
    write('tasks/answer-customer.ts', `
import * as fs from 'node:fs';
import * as path from 'node:path';
import { WaldeTask, WaldeTrigger, WaldeWhatsApp } from '${SDK_ENTRY}';
import type { EventTriggerSource, WaldeWhatsAppCustomerMessage } from '${SDK_ENTRY}';

export class AnswerCustomer extends WaldeTask<WaldeWhatsAppCustomerMessage, void, EventTriggerSource<WaldeWhatsAppCustomerMessage>> {
  readonly inputSchema = WaldeWhatsApp.Message.payload;
  readonly triggers = [WaldeTrigger.event('on-whatsapp', WaldeWhatsApp.Message)];

  async handler({ text, transcription }: WaldeWhatsAppCustomerMessage): Promise<void> {
    fs.mkdirSync('${path.join(root, 'ran')}', { recursive: true });
    fs.writeFileSync('${path.join(root, 'ran/answer-customer.json')}', JSON.stringify({ text, transcription, trigger: this.context.event.source.triggerId }));
  }
}`);
    await start().start();
    const message = {
      messageId: 'wamid.A', sentAt: '2026-12-23T09:14:02Z', number: { identifier: 'default', phoneNumber: '+390230561180' },
      customer: { id: 'IT.1', phoneNumber: '', name: 'Giulia' }, type: 'audio', text: 'Vorrei due pani',
      media: { id: 'm-1', mimeType: 'audio/ogg', fileName: '' }, button: null, quotedMessageId: '', transcription: { status: 'ready' },
    };

    const delivered = await emit('walde.whatsapp.message', JSON.stringify(message));
    expect(delivered).toMatchObject({ status: 200, document: { delivered: [{ task: 'answer-customer', triggerId: 'on-whatsapp', outcome: { kind: 'succeeded' } }] } });
    expect(JSON.parse(fs.readFileSync(path.join(root, 'ran/answer-customer.json'), 'utf8'))).toEqual({ text: 'Vorrei due pani', transcription: { status: 'ready' }, trigger: 'on-whatsapp' });

    const refused = await emit('walde.whatsapp.message', JSON.stringify({ ...message, customer: undefined }));
    expect(refused).toMatchObject({ document: { delivered: [{ task: 'answer-customer', outcome: { kind: 'rejected' } }] } });
  });

  it('runs an event trigger from the trigger route with the body as the event payload, and refuses a delivery without one', async () => {
    await start().start();

    const run = await fetch(`http://127.0.0.1:${port}/_walde/dev/triggers/sync-crm/on-lead`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId: 'l-3' }),
    });
    expect(run.status).toBe(200);
    expect(await run.json()).toEqual({ task: 'sync-crm', triggerId: 'on-lead', triggerKind: 'event', outcome: { kind: 'succeeded', durationMs: expect.any(Number) } });
    expect((ran()[0] as Record<string, unknown>).leadId).toBe('l-3');
    expect((ran()[0] as Record<string, unknown>).publisher).toBe('cli');
    expect(lines.some((line) => line.startsWith('Local trigger run: sync-crm/on-lead (event): succeeded in '))).toBe(true);

    const withoutBody = await fetch(`http://127.0.0.1:${port}/_walde/dev/triggers/sync-crm/on-lead`, { method: 'POST' });
    expect(withoutBody.status).toBe(400);
    // The refusal the CLI maps to its message for a run without a payload.
    expect(await withoutBody.json()).toEqual({ code: 'event-needs-data', error: 'An event trigger needs --data with the event payload.' });
  });

  it('refuses to start on an event trigger that breaks the push\'s rules, with the push\'s message', async () => {
    write('tasks/twice.ts', `
${HEADER}
import { LeadCreated, LeadCreatedPayloadSchema } from '../contracts/lead-created.ts';

export class Twice extends WaldeTask<{ leadId: string }, void, EventTriggerSource<{ leadId: string }>> {
  readonly inputSchema = LeadCreatedPayloadSchema;
  readonly triggers = [WaldeTrigger.event('a', LeadCreated), WaldeTrigger.event('b', LeadCreated)];
  async handler(): Promise<void> {}
}`);
    await expect(start().start()).rejects.toThrow(/declares the trigger "b" with the event name "lead.created", which the trigger "a" of the same task already subscribes to; the runtime routes an event to a trigger by its name\./);

    fs.rmSync(path.join(cloud, 'src/tasks/twice.ts'));
    write('tasks/unbranded.ts', `
${HEADER}

export class Unbranded extends WaldeTask {
  readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as undefined }) };
  readonly triggers = [WaldeTrigger.event('u', { name: 'lead.created', payload: LeadCreatedPayloadSchema })];
  async handler(): Promise<void> {}
}
`.replace("WaldeTrigger.event('u', { name: 'lead.created', payload: LeadCreatedPayloadSchema })", "WaldeTrigger.event('u', { name: 'lead.created' } as never)"));
    await expect(start().start()).rejects.toThrow(/declares the trigger "u" without an event built by WaldeEvent; declare it with WaldeTrigger\.event\("u", WaldeEvent\.define\(\{\.\.\.\}\)\)/);
  });
});

describe('the record of a local event delivery', () => {
  it('names the event queue of the task, derived from the task name as the bundle builder does, and carries the envelope verbatim', () => {
    const now = new Date('2026-12-16T09:14:02.511Z');
    const envelope = buildLocalApplicationEventEnvelope({ name: 'lead.created', data: { leadId: 'l-1' }, source: 'cli', now });
    const [record] = buildLocalEventDeliveryRecord({ taskName: 'sync-crm', envelope, now }).Records;

    expect(record.eventSource).toBe('aws:sqs');
    expect(record.eventSourceARN).toBe(`arn:aws:sqs:local:000000000000:${LOCAL_SITE_ID}-${taskLambdaHash8('sync-crm')}-events`);
    expect(localEventQueueArn('sync-crm')).toBe(record.eventSourceARN);
    expect(record.attributes).toEqual({ ApproximateReceiveCount: '1', SentTimestamp: String(now.getTime()), ApproximateFirstReceiveTimestamp: String(now.getTime()), SenderId: 'walde-dev' });
    expect(record.messageAttributes).toEqual({});
    expect(JSON.parse(record.body)).toEqual({
      version: EVENT_ENVELOPE_VERSION,
      op: 'lead.created',
      target: `${SITE_TARGET_PREFIX}${LOCAL_SITE_ID}`,
      id: expect.any(String),
      time: '2026-12-16T09:14:02.511Z',
      source: 'cli',
      data: { leadId: 'l-1' },
    });
  });

  it('mints a fresh id per publication', () => {
    const now = new Date(0);
    const first = buildLocalApplicationEventEnvelope({ name: 'lead.created', data: {}, source: 'cli', now });
    const second = buildLocalApplicationEventEnvelope({ name: 'lead.created', data: {}, source: 'cli', now });

    expect(first.id).not.toBe(second.id);
    expect(first.target).toBe('site:local-dev-site');
  });
});
