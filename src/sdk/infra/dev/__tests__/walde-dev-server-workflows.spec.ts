import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

/** The SDK's public entry, by absolute path: a file outside the package imports it from here. */
const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

const CLASSIFY = `
import { z } from 'zod';
import { WaldeTask } from '${SDK_ENTRY}';

export class Classify extends WaldeTask<{ message: string }, { category: string }> {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ category: z.string() });
  async handler(): Promise<{ category: string }> {
    return { category: 'order' };
  }
}
`;

const REPLY_API = `
import { z } from 'zod';
import { WaldeApi } from '${SDK_ENTRY}';

export class ReplyApi extends WaldeApi<{ category?: string }, { sent: boolean }> {
  readonly inputSchema = z.object({ category: z.string().optional() });
  readonly outputSchema = z.object({ sent: z.boolean() });
  async handler(): Promise<{ sent: boolean }> {
    return { sent: true };
  }
}
`;

/** A workflow of the two tasks above; `rows` are its transitions after the start. */
const workflowOf = (rows: string): string => `
import { z } from 'zod';
import { WaldeStep, WaldeTransition, WaldeWorkflow } from '${SDK_ENTRY}';
import { Classify } from '../tasks/classify';
import { ReplyApi } from '../apis/reply-api';

const StateSchema = z.object({ message: z.string(), category: z.string().optional() });
type State = z.infer<typeof StateSchema>;

export class HandleRequestWorkflow extends WaldeWorkflow<State> {
  static readonly stateSchema = StateSchema;
  readonly steps = { classify: WaldeStep.of(Classify), reply: WaldeStep.of(ReplyApi) };
  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {
    return [WaldeTransition.start(steps.classify), ${rows}];
  }
}
`;

const COMPLETE = 'WaldeTransition.from(steps.classify).to(steps.reply), WaldeTransition.from(steps.reply).toEnd()';

/** The categories file of a project with the paths given. */
const categoriesOf = (...paths: string[]): string => `
import { WaldeCaseCategories } from '${SDK_ENTRY}';

export class OrderCategories extends WaldeCaseCategories {
  readonly paths = ${JSON.stringify(paths)};
}
`;

/**
 * The workflows of a project under `walde dev` (spec
 * issues/2026-12-23-agentic-orchestration): compiled with the reader and the
 * checks of the push before the server listens. What runs is in
 * walde-dev-server-workflow-runs.spec.ts.
 */
describe('WaldeDevServer: workflows', () => {
  let root: string;
  let server: WaldeDevServer;
  let port: number;
  let listen: MockInstance;
  const lines: string[] = [];

  const sourceOf = (relativePath: string): string => path.join(root, 'dev/cloud/src', relativePath);
  function write(relativePath: string, source: string): void {
    fs.mkdirSync(path.dirname(sourceOf(relativePath)), { recursive: true });
    fs.writeFileSync(sourceOf(relativePath), source);
  }
  /**
   * Whether the dev server asked for its port. A connection to the port would
   * not tell: `freePort` gives it back, and then any other process can have it.
   */
  const hasListened = (): boolean => listen.mock.calls.length > 0;

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    vi.spyOn(console, 'warn').mockImplementation((line: string) => { lines.push(`warning: ${line}`); });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-workflows-'));
    port = await freePort();
    listen = vi.spyOn(net.Server.prototype, 'listen');
    server = new WaldeDevServer({
      tasksDirectories: [sourceOf('tasks'), sourceOf('apis')],
      storesDirectory: sourceOf('stores'),
      localStoreRoot: path.join(root, 'dev/cloud/.walde/stores'),
      userPoolsDirectory: sourceOf('user-pools'),
      localUserPoolRoot: path.join(root, 'dev/cloud/.walde/user-pools'),
      environmentFile: path.join(root, 'dev/cloud/.env.local'),
      port,
      localEngineFile: path.resolve(__dirname, '../../../../../../local-engine/dist/local-engine.cjs'),
    });
    write('tasks/classify.ts', CLASSIFY);
    write('apis/reply-api.ts', REPLY_API);
  });

  afterEach(async () => {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('checks a workflow, says how to start it, and mounts its API but not the task that is only a step', async () => {
    write('workflows/handle-request.ts', workflowOf(COMPLETE));

    await server.start();

    expect(lines).toContain('Local workflow: handle-request version 1 (2 steps)');
    const post = async (route: string): Promise<number> =>
      (await fetch(`http://127.0.0.1:${port}/_walde/api/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status;
    expect(await post('reply-api')).toBe(200);
    expect(await post('classify')).toBe(404);
  });

  it('checks the version classes of a workflow, and refuses a versions file without one', async () => {
    write('workflows/handle-request.versions.ts', `
import { z } from 'zod';
import { WaldeWorkflowVersion } from '${SDK_ENTRY}';

export class Flow extends WaldeWorkflowVersion {
  static readonly version = '1';
  static readonly stateSchema = z.object({ message: z.string(), category: z.string().optional() });
}
`);
    write('workflows/handle-request.ts', workflowOf(COMPLETE)
      .replace('static readonly stateSchema = StateSchema;', 'static readonly versions = WaldeWorkflow.versions(Flow);')
      .replace("import { Classify }", "import { Flow } from './handle-request.versions';\nimport { Classify }"));

    await server.start();
    expect(lines).toContain('Local workflow: handle-request version 1 (2 steps)');
    await server.stop();

    fs.rmSync(sourceOf('workflows/handle-request.ts'));
    await expect(server.start()).rejects.toThrow('handle-request.versions.ts" has no workflow; create "handle-request.ts" beside it or delete the file.');
  });

  it('lists what starts a workflow, each with its command', async () => {
    write('workflows/handle-request.ts', workflowOf(COMPLETE).replace('  readonly steps', `  readonly triggers = [
    WaldeTrigger.event('received', WaldeEvent.define({ name: 'request.received', payload: z.object({ message: z.string() }) })),
    WaldeTrigger.whatsapp('order'),
    WaldeTrigger.schedule('daily', WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome').withInput({ message: 'Check' })),
  ];
  readonly steps`).replace('import { WaldeStep,', 'import { WaldeEvent, WaldeSchedule, WaldeTrigger, WaldeStep,'));

    await server.start();

    const first = lines.indexOf('Local workflow: handle-request version 1 (2 steps)');
    expect(lines.slice(first + 1, first + 5).map((line) => line.trim().replace(/ {2,}/, ' | ')).sort()).toEqual([
      'api | walde workflow start handle-request --local',
      "event request.received | walde event emit request.received --data '{…}'",
      'schedule daily | walde workflow start handle-request --local --trigger daily',
      'whatsapp order | walde workflow start handle-request --local --trigger order',
    ]);
  });

  it('refuses to start without the engine, and only when the project declares a workflow', async () => {
    const withoutEngine = (): WaldeDevServer => new WaldeDevServer({
      tasksDirectories: [sourceOf('tasks'), sourceOf('apis')],
      storesDirectory: sourceOf('stores'),
      localStoreRoot: path.join(root, 'dev/cloud/.walde/stores'),
      userPoolsDirectory: sourceOf('user-pools'),
      localUserPoolRoot: path.join(root, 'dev/cloud/.walde/user-pools'),
      environmentFile: path.join(root, 'dev/cloud/.env.local'),
      port,
      localEngineFile: path.join(root, 'missing.cjs'),
    });
    // A task that is only a step is refused without a workflow.
    fs.rmSync(sourceOf('tasks/classify.ts'));
    const other = withoutEngine();
    await other.start();
    await other.stop();
    listen.mockClear();

    write('tasks/classify.ts', CLASSIFY);
    write('workflows/handle-request.ts', workflowOf(COMPLETE));
    await expect(withoutEngine().start()).rejects.toThrow('This copy of @walde.ai/sdk has no workflow engine. Install it again in dev/cloud.');
    expect(hasListened()).toBe(false);
  });

  it('refuses to start when two workflows declare one WhatsApp command, with the message of the push', async () => {
    const commanded = workflowOf(COMPLETE)
      .replace('  readonly steps', "  readonly triggers = [WaldeTrigger.whatsapp('order')];\n  readonly steps")
      .replace('import { WaldeStep,', 'import { WaldeTrigger, WaldeStep,');
    write('workflows/handle-request.ts', commanded);
    write('workflows/handle-order.ts', commanded.replace('HandleRequestWorkflow', 'HandleOrderWorkflow'));

    await expect(server.start()).rejects.toThrow('The workflows "handle-order" and "handle-request" both declare the WhatsApp command "/order".');
    expect(hasListened()).toBe(false);
  });

  const REQUEST_QUOTE = `
import { z } from 'zod';
import { WaldeCallbackStep } from '${SDK_ENTRY}';

export class RequestQuote extends WaldeCallbackStep<{ message: string }, { category: string }> {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ category: z.string() });
  async send(): Promise<void> {}
}
`;

  it('checks a callback step and the workflow that places it, and mounts nothing for it', async () => {
    // No workflow of this test places it, and a task without a trigger is refused.
    fs.rmSync(sourceOf('tasks/classify.ts'));
    write('steps/request-quote.ts', REQUEST_QUOTE);
    write('workflows/handle-request.ts', workflowOf(COMPLETE)
      .replace("import { Classify } from '../tasks/classify';", "import { RequestQuote } from '../steps/request-quote';")
      .replace('WaldeStep.of(Classify)', 'WaldeStep.of(RequestQuote)'));

    await server.start();

    expect(lines).toContainEqual(expect.stringMatching(/^Local callback step: request-quote {2}.*dev\/cloud\/src\/steps\/request-quote\.ts$/));
    expect(lines).toContain('Local workflow: handle-request version 1 (2 steps)');
    expect(lines).toContainEqual(expect.stringContaining('the step "classify" waits for a callback without a timeout'));
    expect((await fetch(`http://127.0.0.1:${port}/_walde/api/request-quote`, { method: 'POST', body: '{}' })).status).toBe(404);
  });

  const APPROVE_REFUND = `
import { z } from 'zod';
import { WaldeHumanStep, WaldeUser, type WaldeHumanQuestion } from '${SDK_ENTRY}';

export class ApproveRefund extends WaldeHumanStep<{ message: string }, { category: string }> {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ category: z.string() });
  readonly channels = ['whatsapp'] as const;
  readonly reply = { category: 'answer' } as const;
  async ask({ message }: { message: string }): Promise<WaldeHumanQuestion> {
    return { to: WaldeUser.email('anna@pizzeria.example'), text: message };
  }
}
`;

  it('checks a human step, and mounts nothing for it', async () => {
    // No workflow of this test places it, and a task without a trigger is refused.
    fs.rmSync(sourceOf('tasks/classify.ts'));
    write('steps/approve-refund.ts', APPROVE_REFUND);

    await server.start();

    expect(lines).toContainEqual(expect.stringMatching(/^Local human step: approve-refund {2}.*dev\/cloud\/src\/steps\/approve-refund\.ts$/));
    expect((await fetch(`http://127.0.0.1:${port}/_walde/api/approve-refund`, { method: 'POST', body: '{}' })).status).toBe(404);
  });

  it('refuses to start on a human step outside of the steps directory', async () => {
    write('tasks/approve-refund.ts', APPROVE_REFUND);

    await expect(server.start()).rejects.toThrow('tasks/approve-refund.ts exports the human step "approve-refund"; move it to dev/cloud/src/steps.');
    expect(hasListened()).toBe(false);
  });

  it('refuses to start on a callback step outside of the steps directory', async () => {
    write('tasks/request-quote.ts', REQUEST_QUOTE);

    await expect(server.start()).rejects.toThrow('tasks/request-quote.ts exports the callback step "request-quote"; move it to dev/cloud/src/steps.');
    expect(hasListened()).toBe(false);
  });

  it('refuses to start on a workflow with problems, with the message of the push, before it listens', async () => {
    write('workflows/handle-request.ts', workflowOf('WaldeTransition.from(steps.classify).to(steps.reply)'));

    await expect(server.start()).rejects.toThrow([
      'The workflow file "dev/cloud/src/workflows/handle-request.ts" has 1 problem:',
      '  - The step "reply" has no outgoing transition.',
    ].join('\n'));
    expect(hasListened()).toBe(false);
  });

  it('names the workflow file that cannot be loaded', async () => {
    write('workflows/handle-request.ts', `${workflowOf(COMPLETE)}\nthrow new Error('no template');\n`);

    await expect(server.start()).rejects.toThrow('The workflow file "dev/cloud/src/workflows/handle-request.ts" could not be compiled: no template.');
  });

  it('prints the warnings of a workflow', async () => {
    write('workflows/handle-request.ts', workflowOf(COMPLETE));

    await server.start();

    expect(lines).toContain('warning: The workflow "handle-request": the step "reply" returns "sent", which the state does not declare, so no later step can read it.');
  });

  it('compares the timeout of a step with the one of its task', async () => {
    write('workflows/handle-request.ts', workflowOf(COMPLETE).replace('WaldeStep.of(Classify)', "WaldeStep.of(Classify).timeout('1h')"));

    await server.start();

    expect(lines).toContainEqual(expect.stringMatching(
      /^warning: The workflow "handle-request": the step "classify" has a timeout of 1h, but its task "classify" stops after \d+[smh]\. Raise the timeout of the task's runtime\.$/,
    ));
  });

  it('reads the case categories before the workflows and says how many there are', async () => {
    write('cases/categories.ts', categoriesOf('orders', 'orders/new', 'orders/new/out-of-stock', 'complaints'));
    write('workflows/handle-request.ts', workflowOf(COMPLETE));

    await server.start();

    expect(lines.filter((line) => /^Local (case|workflow)/.test(line))).toEqual([
      'Local case categories: 4 paths',
      'Local workflow: handle-request version 1 (2 steps)',
      'Local cases: 0 cases, 0 runs in progress (dev/cloud/.walde/cases)',
    ]);
  });

  it('counts one path as one, and says nothing of a project without the file', async () => {
    write('workflows/handle-request.ts', workflowOf(COMPLETE));
    await server.start();
    expect(lines.filter((line) => line.startsWith('Local case categories'))).toEqual([]);
    await server.stop();

    write('cases/categories.ts', categoriesOf('orders'));
    await server.start();
    expect(lines).toContain('Local case categories: 1 path');
  });

  it('accepts a workflow whose default category the project declares, and refuses one it does not', async () => {
    const filedUnder = (category: string): string => workflowOf(COMPLETE)
      .replace("import { Classify }", "import { OrderCategories } from '../cases/categories';\nimport { Classify }")
      .replace('  readonly steps', `  static readonly categories = OrderCategories;\n  static readonly defaultCategory = '${category}';\n  readonly steps`);
    write('cases/categories.ts', categoriesOf('orders', 'orders/new'));
    write('workflows/handle-request.ts', filedUnder('orders/new'));
    await server.start();
    expect(lines).toContain('Local workflow: handle-request version 1 (2 steps)');
    await server.stop();
    expect(hasListened()).toBe(true);
    listen.mockClear();

    write('workflows/handle-order.ts', filedUnder('refunds').replace('HandleRequestWorkflow', 'HandleOrderWorkflow'));
    await expect(server.start()).rejects.toThrow(
      'The workflow file "dev/cloud/src/workflows/handle-order.ts" declares the defaultCategory "refunds", which is not among the paths of OrderCategories.',
    );
    expect(hasListened()).toBe(false);
  });

  it.each([
    ['cases/categories.ts', categoriesOf('orders', 'Orders/New'), 'The case categories file "dev/cloud/src/cases/categories.ts" declares the invalid path "Orders/New"; a path is names separated by "/", each 1 to 60 lowercase letters, digits or dashes that never start or end with a dash.'],
    ['cases/categories.ts', "throw new Error('no list');\nexport {};\n", 'The case categories file "dev/cloud/src/cases/categories.ts" could not be read: no list.'],
    ['cases/orders.ts', categoriesOf('orders'), 'The file "dev/cloud/src/cases/orders.ts" is not read; dev/cloud/src/cases holds only categories.ts.'],
  ])('refuses to start on a problem of %s, with the message of the push, before it listens', async (file, source, message) => {
    write(file, source);
    write('workflows/handle-request.ts', workflowOf(COMPLETE));

    await expect(server.start()).rejects.toThrow(message);
    expect(hasListened()).toBe(false);
  });

  it('checks the WhatsApp templates before it listens, with the message of the push', async () => {
    const template = (name: string, body: string): string => `
import { WaldeWhatsAppTemplate } from '${SDK_ENTRY}';

export class ${name} extends WaldeWhatsAppTemplate {
  static readonly category = WaldeWhatsAppTemplate.UTILITY;
  static readonly variables = { order: '4821' };
  static readonly body = { en: '${body}' };
}
`;
    write('workflows/handle-request.ts', workflowOf(COMPLETE));
    write('templates/order-ready.ts', template('OrderReady', 'Your order {{order}} is ready.'));
    await server.start();
    expect(lines).toContain('Local WhatsApp templates: 1');
    await server.stop();
    listen.mockClear();

    write('templates/order-late.ts', template('OrderLate', '{{order}} is late.'));
    await expect(server.start()).rejects.toThrow('dev/cloud/src/templates/order-late.ts: The template "OrderLate" has a text in "en" that starts or ends with a variable, which Meta refuses.');
    expect(hasListened()).toBe(false);
  });

  it('refuses a task without a trigger that no workflow uses, with the message of the push', async () => {
    await expect(server.start()).rejects.toThrow(
      `The task file "${sourceOf('tasks/classify.ts')}" declares a task of kind "task" with no trigger; declare one with WaldeTrigger.schedule(...) or WaldeTrigger.event(...), use it as a step of a workflow, or extend WaldeApi to serve it over HTTP.`,
    );
    expect(hasListened()).toBe(false);
  });
});
