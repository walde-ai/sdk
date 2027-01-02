import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

/** The SDK's public entry, by absolute path: a file outside the package imports it from here. */
const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');
/** The engine as `packages/local-engine` builds it. */
const ENGINE = path.resolve(__dirname, '../../../../../../local-engine/dist/local-engine.cjs');

const taskOf = (name: string, output: string, body: string): string => `
import { z } from 'zod';
import { WaldeTask } from '${SDK_ENTRY}';

export class ${name} extends WaldeTask<{ message: string }, Record<string, unknown>> {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ ${output} });
  async handler(input: { message: string }): Promise<Record<string, unknown>> { ${body} }
}
`;

const CLASSIFY = taskOf('Classify', 'category: z.string()', "return { category: 'order' };");

const REQUEST_PAYMENT = `
import { z } from 'zod';
import { WaldeCallbackStep } from '${SDK_ENTRY}';

export class RequestPayment extends WaldeCallbackStep<{ message: string }, { paid: boolean }> {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ paid: z.boolean() });
  async send(): Promise<void> {}
}
`;

const APPROVE = `
import { z } from 'zod';
import { WaldeHumanStep, WaldeUser, type WaldeHumanQuestion } from '${SDK_ENTRY}';

export class Approve extends WaldeHumanStep<{ message: string }, { reason: string }> {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ reason: z.string() });
  readonly channels = ['whatsapp'] as const;
  readonly reply = { reason: 'answer' } as const;
  async ask({ message }: { message: string }): Promise<WaldeHumanQuestion> {
    return { to: WaldeUser.email('anna@example.com'), text: 'Approve: ' + message };
  }
}
`;

/** A workflow over the steps given, in their order. */
const workflowOf = (steps: Readonly<Record<string, string>>, members = ''): string => {
  const names = Object.keys(steps);
  const rows = names.map((name, index) => `WaldeTransition.from(steps.${name}).${index + 1 < names.length ? `to(steps.${names[index + 1]})` : 'toEnd()'}`);
  const imports = Object.values(steps).map((file) => {
    const className = file.split('/').pop()!.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('');
    return `import { ${className} } from '../${file}';`;
  });
  const classes = names.map((name) => `${name}: WaldeStep.of(${steps[name].split('/').pop()!.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}).timeout('1h')`);
  return `
import { z } from 'zod';
import { WaldeEvent, WaldeSchedule, WaldeStep, WaldeTransition, WaldeTrigger, WaldeWorkflow } from '${SDK_ENTRY}';
${imports.join('\n')}

const StateSchema = z.object({ message: z.string(), category: z.string().optional(), text: z.string().optional(), size: z.number().optional(), paid: z.boolean().optional(), reason: z.string().optional() });
type State = z.infer<typeof StateSchema>;

export class HandleRequestWorkflow extends WaldeWorkflow<State> {
  static readonly stateSchema = StateSchema;
  ${members}
  readonly steps = { ${classes.join(', ')} };
  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {
    return [WaldeTransition.start(steps.${names[0]}), ${rows.join(', ')}];
  }
}
`;
};

const COMMAND = { 'Content-Type': 'application/json', 'x-walde-dev': '1' };

interface Answered {
  readonly status: number;
  readonly body: { readonly payload: Record<string, any>; readonly metadata: Record<string, any> } & Record<string, any>;
  readonly headers: Headers;
}

describe('WaldeDevServer: runs of workflows', () => {
  let root: string;
  let port: number;
  let server: WaldeDevServer;
  const lines: string[] = [];

  function write(relativePath: string, source: string): void {
    const file = path.join(root, 'dev/cloud/src', relativePath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
  }

  const makeServer = (localEngineFile = ENGINE): WaldeDevServer => new WaldeDevServer({
    tasksDirectories: [path.join(root, 'dev/cloud/src/tasks'), path.join(root, 'dev/cloud/src/apis')],
    storesDirectory: path.join(root, 'dev/cloud/src/stores'),
    localStoreRoot: path.join(root, 'dev/cloud/.walde/stores'),
    userPoolsDirectory: path.join(root, 'dev/cloud/src/user-pools'),
    localUserPoolRoot: path.join(root, 'dev/cloud/.walde/user-pools'),
    environmentFile: path.join(root, 'dev/cloud/.env.local'),
    port,
    localEngineFile,
  });

  async function send(route: string, body: unknown, headers: Record<string, string> = COMMAND): Promise<Answered> {
    const response = await fetch(`http://localhost:${port}${route}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: response.status, headers: response.headers, body: await response.json() as Answered['body'] };
  }

  const start = async (state: object = { message: 'Hi' }): Promise<Answered> =>
    await send('/_walde/dev/cases/operations', { op: 'start-execution', workflow: 'handle-request', state, requestId: randomUUID() });
  const onCase = async (operation: object, reference = 1): Promise<Answered> => await send(`/_walde/dev/cases/${reference}/operations`, operation);
  const run = (): readonly string[] => lines.filter((line) => line.startsWith('[workflow]') || line.startsWith(' '.repeat(13)));

  async function line(pattern: RegExp): Promise<RegExpExecArray> {
    return await vi.waitFor(() => {
      const found = lines.map((text) => pattern.exec(text)).find((match) => match !== null);
      if (found === undefined || found === null) {
        throw new Error(`No line fits ${String(pattern)}:\n${lines.join('\n')}`);
      }
      return found;
    }, { timeout: 4_000 });
  }

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((text: string) => { lines.push(text); });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-runs-')));
    port = await freePort();
    server = makeServer();
  });

  afterEach(async () => {
    await server.stop();
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('runs a workflow to its end and says so in the terminal', async () => {
    write('tasks/classify.ts', CLASSIFY);
    write('workflows/handle-request.ts', workflowOf({ classify: 'tasks/classify' }));
    await server.start();
    expect(lines).toContain('Local workflow: handle-request version 1 (1 step)');
    expect(lines).toContain('Local cases: 0 cases, 0 runs in progress (dev/cloud/.walde/cases)');

    const started = await start();

    expect(started).toMatchObject({ status: 200, body: { payload: { case: { reference: 1 }, repeated: false } } });
    await line(/#1 handle-request {2}ended$/);
    expect(run()).toEqual([
      '[workflow] #1 handle-request  started through the API',
      expect.stringMatching(/^\[workflow\] #1 handle-request {2}classify succeeded in \d+ ms$/),
      '[workflow] #1 handle-request  ended',
    ]);
    const { body: { payload } } = await onCase({ op: 'get' });
    expect(payload).toMatchObject({ status: 'resolved' });
  }, 20_000); // the first test of the file also loads the engine

  it('answers a refusal as the API of the platform does', async () => {
    write('tasks/classify.ts', CLASSIFY);
    write('workflows/handle-request.ts', workflowOf({ classify: 'tasks/classify' }));
    await server.start();

    expect(await onCase({ op: 'get' }, 7)).toMatchObject({ status: 404, body: { payload: {}, metadata: { error: expect.stringMatching(/^case\/not-found: /) } } });
    expect(await start({ message: 4 })).toMatchObject({ status: 400, body: { metadata: { error: expect.stringMatching(/^workflow\/invalid-state: /), issues: [{ path: expect.any(String), message: expect.any(String) }] } } });
    expect((await fetch(`http://localhost:${port}/_walde/dev/cases/1/operations`, { method: 'POST', headers: COMMAND, body: 'no' })).status).toBe(400);
  });

  it('starts a run from an event, whether a command or a task publishes it', async () => {
    const event = "WaldeEvent.define({ name: 'order.paid', payload: z.object({ message: z.string() }) })";
    write('tasks/classify.ts', CLASSIFY);
    write('workflows/handle-request.ts', workflowOf({ classify: 'tasks/classify' }, `readonly triggers = [WaldeTrigger.event('paid', ${event})];`));
    write('apis/pay-api.ts', `
import { z } from 'zod';
import { WaldeApi, WaldeEvent } from '${SDK_ENTRY}';
const OrderPaid = ${event};
export class PayApi extends WaldeApi<{ message: string }, Record<string, never>> {
  readonly inputSchema = z.object({ message: z.string() });
  async handler(input: { message: string }): Promise<Record<string, never>> {
    (await this.context.cloud.events().emit(OrderPaid, input).resolve()).unwrap();
    return {};
  }
}
`);
    await server.start();

    const emitted = await send('/_walde/dev/events/order.paid', { message: 'Paid' });
    expect(emitted.body).toMatchObject({ delivered: [], started: [{ workflow: 'handle-request', caseReference: 1 }] });
    await line(/#1 handle-request {2}ended$/);

    await fetch(`http://localhost:${port}/_walde/api/pay-api`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"message":"Paid again"}' });
    await line(/#2 handle-request {2}started by the event paid$/);
    await line(/#2 handle-request {2}ended$/);

    expect(await send('/_walde/dev/events/order.lost', {})).toMatchObject({ status: 404, body: { error: 'No task or workflow subscribes to order.lost. Subscribed events: order.paid.' } });
  });

  it('starts a run as a schedule or a command would', async () => {
    write('tasks/classify.ts', CLASSIFY);
    write('workflows/handle-request.ts', workflowOf({ classify: 'tasks/classify' },
      "readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('02:00').inTimeZone('Europe/Rome').withInput({ message: 'Check' }))];"));
    await server.start();

    expect(await send('/_walde/dev/workflows/handle-request/triggers/nightly', { data: null })).toMatchObject({ status: 200, body: { payload: { case: { reference: 1 } } } });
    await line(/#1 handle-request {2}started by the schedule nightly$/);
    await line(/#1 handle-request {2}ended$/);
  });

  it('waits for a callback at the address that it prints', async () => {
    write('steps/request-payment.ts', REQUEST_PAYMENT);
    write('tasks/classify.ts', CLASSIFY);
    write('workflows/handle-request.ts', workflowOf({ classify: 'tasks/classify', payment: 'steps/request-payment' }));
    await server.start();
    expect(lines).toContainEqual(expect.stringMatching(/^Local callback step: request-payment {2}\S*dev\/cloud\/src\/steps\/request-payment\.ts$/));
    await start();
    const [, route] = await line(/Answer it: curl .* http:\/\/localhost:\d+(\/v1\/workflow-steps\/complete\/\S+)$/);

    const complete = (body: object): Promise<Answered> => send(route, body, { 'Content-Type': 'application/json' });
    expect(await complete({ paid: 'yes' })).toMatchObject({ status: 400, body: { payload: { issues: [{ path: expect.any(String) }] } } });
    expect(await complete({ paid: true })).toMatchObject({ status: 202, body: { payload: { accepted: true } } });
    await line(/#1 handle-request {2}ended$/);
    expect((await complete({ paid: false })).status).toBe(409);
  });

  it('prints a question, takes the answer, and skips a time limit', async () => {
    write('steps/approve.ts', APPROVE);
    write('workflows/handle-request.ts', workflowOf({ approve: 'steps/approve' }));
    await server.start();
    await start();
    await line(/#1 handle-request {2}approve asks anna@example\.com: .*Approve: Hi/);

    expect(await send('/_walde/dev/cases/1/skip', { timeout: false })).toMatchObject({ status: 409 });
    expect((await send('/_walde/dev/cases/1/answer', { text: 'Fine', files: [] })).body.payload).toEqual({ step: 'approve', person: 'anna@example.com' });
    await line(/#1 handle-request {2}ended$/);
  });

  it('moves a large value through its own addresses', async () => {
    write('tasks/write-text.ts', taskOf('WriteText', 'text: z.string()', "return { text: 'a'.repeat(400_000) };"));
    write('tasks/measure.ts', taskOf('Measure', 'size: z.number()', 'return { size: (input as { text?: string }).text?.length ?? 0 };')
      .replace('inputSchema = z.object({ message: z.string() })', 'inputSchema = z.object({ message: z.string(), text: z.string() })'));
    write('workflows/handle-request.ts', workflowOf({ write: 'tasks/write-text', measure: 'tasks/measure' }));
    await server.start();
    await start();

    await line(/#1 handle-request {2}ended$/);
    expect(JSON.stringify((await onCase({ op: 'latest-state' })).body.payload)).toContain('"size":400000');
  });

  it('takes a file of a step into the case and gives it back', async () => {
    write('tasks/write-text.ts', taskOf('WriteText', 'text: z.string()', "await this.context.case.attachFile({ name: 'note.txt', contentType: 'text/plain', body: 'A note' }); return { text: 'done' };"));
    write('workflows/handle-request.ts', workflowOf({ write: 'tasks/write-text' }));
    await server.start();
    await start();
    await line(/#1 handle-request {2}ended$/);

    const { body: { payload: { items: [file] } } } = await onCase({ op: 'files' });
    expect(file).toMatchObject({ name: 'note.txt' });
    const { body: { payload: { target } } } = await onCase({ op: 'open-file', fileId: file.id });
    const download = await fetch(target.url);
    expect(download.headers.get('content-disposition')).toContain('note.txt');
    expect(await download.text()).toBe('A note');
    expect((await fetch(`http://localhost:${port}/_walde/dev/objects/unknown`)).status).toBe(403);
  });

  it('gives the code of the project its cases, as far as its grants go', async () => {
    write('tasks/classify.ts', CLASSIFY);
    write('workflows/handle-request.ts', workflowOf({ classify: 'tasks/classify' }));
    write('apis/desk-api.ts', `
import { z } from 'zod';
import { WaldeApi, WaldeCases } from '${SDK_ENTRY}';
export class DeskApi extends WaldeApi<{ op: string }, Record<string, unknown>> {
  readonly inputSchema = z.object({ op: z.string() });
  readonly permissions = [WaldeCases.grant().read().write().runs()] as const;
  async handler({ op }: { op: string }): Promise<Record<string, unknown>> {
    const cloud = this.cloud();
    const work: Record<string, () => { resolve(): Promise<any> }> = {
      start: () => cloud.cases().startExecution({ workflow: 'handle-request', state: { message: 'From code' } } as never),
      list: () => cloud.cases().list(),
      attach: () => cloud.case({ reference: 1 }).attachFile({ name: 'note.txt', contentType: 'text/plain', body: new TextEncoder().encode('A note') }),
      lost: () => cloud.case({ reference: 9 }).get(),
      delete: () => (cloud.case({ reference: 1 }) as any).delete(),
    };
    const done = await work[op]().resolve();
    return done.isErr() ? { error: done.unwrapErr().message, reason: done.unwrapErr().reason ?? null } : { value: done.unwrap() };
  }
}
`);
    await server.start();
    const desk = async (op: string): Promise<Record<string, any>> => {
      const response = await fetch(`http://localhost:${port}/_walde/api/desk-api`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op }) });
      const body = await response.json() as Record<string, any>;
      return body.payload ?? body;
    };

    expect(await desk('start')).toMatchObject({ value: { case: { reference: 1 }, repeated: false } });
    await line(/#1 handle-request {2}ended$/);
    expect(JSON.stringify(await desk('list'))).toContain('"reference":1');
    expect(await desk('attach')).toMatchObject({ value: { id: expect.any(String) } });
    expect((await onCase({ op: 'files' })).body.payload.items).toMatchObject([{ name: 'note.txt' }]);
    expect(await desk('lost')).toMatchObject({ reason: 'not-found' });
    expect(await desk('delete')).toMatchObject({ error: expect.stringContaining('does not grant delete on cases') });
  });

  it('does not let a step resolve the case that it runs for', async () => {
    write('tasks/classify.ts', CLASSIFY
      .replace('import { WaldeTask }', 'import { WaldeCases, WaldeTask }')
      .replace('  async handler', '  readonly permissions = [WaldeCases.grant().manage()] as const;\n  async handler')
      .replace("return { category: 'order' };", "const done = await (this as any).cloud().case({ reference: 1 }).resolveAs({ resolution: 'completed' }).resolve(); return { category: done.isErr() ? done.unwrapErr().reason : 'resolved' };"));
    write('workflows/handle-request.ts', workflowOf({ classify: 'tasks/classify' }));
    await server.start();
    await start();

    await line(/#1 handle-request {2}ended$/);
    const { body: { payload } } = await onCase({ op: 'latest-state' });
    expect(payload).toMatchObject({ state: { category: 'own-case' } });
  });

  it.each([
    ['a project without workflows', ENGINE, 'This project has no workflow, so it has no cases. Only a run of a workflow makes a case.'],
    ['an SDK without the engine', path.join(os.tmpdir(), 'no-such-engine.cjs'), 'Cases are not available here. Push this task and call it on the site.'],
  ])('says why code has no cases, for %s', async (_, engineFile, message) => {
    write('apis/desk-api.ts', `
import { z } from 'zod';
import { WaldeApi, WaldeCases } from '${SDK_ENTRY}';
export class DeskApi extends WaldeApi<{ op: string }, Record<string, unknown>> {
  readonly inputSchema = z.object({ op: z.string() });
  readonly permissions = [WaldeCases.grant().read()] as const;
  async handler(): Promise<Record<string, unknown>> {
    const found = await this.cloud().cases().list().resolve();
    return { error: found.isErr() ? found.unwrapErr().message : null };
  }
}
`);
    server = makeServer(engineFile);
    await server.start();

    const response = await fetch(`http://localhost:${port}/_walde/api/desk-api`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"op":"list"}' });

    expect(JSON.stringify(await response.json())).toContain(message);
  });

  it('says which project it serves', async () => {
    write('tasks/classify.ts', CLASSIFY);
    write('workflows/handle-request.ts', workflowOf({ classify: 'tasks/classify' }));
    await server.start();

    const project = await fetch(`http://localhost:${port}/_walde/dev/project`, { headers: COMMAND });
    expect(await project.json()).toEqual({ apiVersion: '2026-12-23', root, sdkVersion: expect.stringMatching(/^\d+\.\d+\.\d+/), workflows: true });
  });

  it('refuses a request that is not of a command, and lets no page read an answer', async () => {
    write('tasks/classify.ts', CLASSIFY);
    write('workflows/handle-request.ts', workflowOf({ classify: 'tasks/classify' }));
    await server.start();
    const routes = ['/_walde/dev/cases/operations', '/_walde/dev/cases/1/operations', '/_walde/dev/cases/1/skip', '/_walde/dev/cases/1/answer', '/_walde/dev/workflows/handle-request/triggers/x'];

    for (const route of routes) {
      const refused = await send(route, {}, { 'Content-Type': 'application/json' });
      expect(refused).toMatchObject({ status: 403, body: { code: 'not-local' } });
      expect(refused.headers.get('access-control-allow-origin')).toBeNull();
      expect((await fetch(`http://localhost:${port}${route}`, { method: 'OPTIONS' })).status).toBe(403);
    }
    expect((await fetch(`http://localhost:${port}/_walde/dev/project`)).status).toBe(403);
    expect((await onCase({ op: 'get' })).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('goes on after a stop, with the same run', async () => {
    write('steps/request-payment.ts', REQUEST_PAYMENT);
    write('workflows/handle-request.ts', workflowOf({ payment: 'steps/request-payment' }));
    await server.start();
    await start();
    const [, route] = await line(/Answer it: curl .* http:\/\/localhost:\d+(\/v1\/workflow-steps\/complete\/\S+)$/);
    await server.stop();

    lines.length = 0;
    server = makeServer();
    await server.start();
    expect(lines).toContain('Local cases: 1 case, 1 run in progress (dev/cloud/.walde/cases)');
    expect((await send(route, { paid: true }, { 'Content-Type': 'application/json' })).status).toBe(202);
    await line(/#1 handle-request {2}ended$/);
  });

  it('refuses a second server on the same project', async () => {
    write('tasks/classify.ts', CLASSIFY);
    write('workflows/handle-request.ts', workflowOf({ classify: 'tasks/classify' }));
    await server.start();
    fs.writeFileSync(path.join(root, 'dev/cloud/.walde/cases/session.json'),
      JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(root, 'dev/cloud/.walde/cases/session.json'), 'utf8')), processId: process.ppid }));

    await expect(makeServer().start()).rejects.toThrow(`Another walde dev (process ${process.ppid}, port ${port}) uses dev/cloud/.walde/cases.`);
  });

  it('loads no engine and writes nothing for a project without workflows', async () => {
    await server.start();

    expect(fs.existsSync(path.join(root, 'dev/cloud/.walde/cases'))).toBe(false);
    expect(await onCase({ op: 'get' })).toMatchObject({ status: 404, body: { metadata: { error: 'This project has no workflow.' } } });
  });
});
