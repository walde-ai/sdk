import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';

async function getFreePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to allocate port'));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

describe('WaldeDevServer response headers', () => {
  let rootDir: string;
  let server: WaldeDevServer | null = null;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-unit-'));
    fs.mkdirSync(path.join(rootDir, 'apis'), { recursive: true });
    fs.mkdirSync(path.join(rootDir, 'stores'), { recursive: true });
    fs.mkdirSync(path.join(rootDir, 'user-pools'), { recursive: true });
  });

  afterEach(async () => {
    if (server !== null) {
      await server.stop();
      server = null;
    }
    fs.rmSync(rootDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('sets Cache-Control: no-store on writeJsonResponse answers (404)', async () => {
    const port = await getFreePort();
    server = new WaldeDevServer({
      apisDirectory: path.join(rootDir, 'apis'),
      storesDirectory: path.join(rootDir, 'stores'),
      localStoreRoot: path.join(rootDir, '.walde/stores'),
      userPoolsDirectory: path.join(rootDir, 'user-pools'),
      localUserPoolRoot: path.join(rootDir, '.walde/user-pools'),
      environmentFile: path.join(rootDir, '.env.local'),
      port,
    });
    await server.start();

    const notFound = await fetch(`http://127.0.0.1:${port}/_walde/api/missing-route`);
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get('cache-control')).toBe('no-store');
    expect(notFound.headers.get('content-type')).toContain('application/json');
    expect(notFound.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('refuses to start when an API task takes a route API Gateway reserves, as the push refuses it (#1763)', async () => {
    fs.writeFileSync(
      path.join(rootDir, 'apis', 'ping.ts'),
      'export class Ping { readonly inputSchema = undefined; async handler() { return { revision: 1 }; } }\n',
      'utf8',
    );
    const port = await getFreePort();
    server = new WaldeDevServer({
      apisDirectory: path.join(rootDir, 'apis'),
      storesDirectory: path.join(rootDir, 'stores'),
      localStoreRoot: path.join(rootDir, '.walde/stores'),
      userPoolsDirectory: path.join(rootDir, 'user-pools'),
      localUserPoolRoot: path.join(rootDir, '.walde/user-pools'),
      environmentFile: path.join(rootDir, '.env.local'),
      port,
    });

    await expect(server.start()).rejects.toThrow(/route name "ping" is reserved/);
    server = null;
  });

  it('answers 504 with the failure envelope when an API outlives the timeout of its runtime', async () => {
    const sdkEntry = path.resolve(__dirname, '../../../../node.ts');
    fs.writeFileSync(
      path.join(rootDir, 'apis', 'slow-quote.ts'),
      `import { WaldeApi, WaldeInput, WaldeRuntime } from '${sdkEntry}';
export class SlowQuote extends WaldeApi<undefined, void> {
  readonly runtime = WaldeRuntime.dedicated({ timeout: '1s' });
  readonly inputSchema = WaldeInput.none();
  async handler(): Promise<void> { await new Promise(() => undefined); }
}
`,
      'utf8',
    );
    const port = await getFreePort();
    server = new WaldeDevServer({
      apisDirectory: path.join(rootDir, 'apis'),
      storesDirectory: path.join(rootDir, 'stores'),
      localStoreRoot: path.join(rootDir, '.walde/stores'),
      userPoolsDirectory: path.join(rootDir, 'user-pools'),
      localUserPoolRoot: path.join(rootDir, '.walde/user-pools'),
      environmentFile: path.join(rootDir, '.env.local'),
      port,
    });
    await server.start();

    const answer = await fetch(`http://127.0.0.1:${port}/_walde/api/slow-quote`);

    expect(answer.status).toBe(504);
    expect(await answer.json()).toMatchObject({
      payload: {},
      metadata: { code: 'internal', error: 'Task timed out after 1 second; the handler may still be running' },
    });
  });

  it('fires this.context.signal before the timeout, so a handler that listens still answers', async () => {
    const sdkEntry = path.resolve(__dirname, '../../../../node.ts');
    fs.writeFileSync(
      path.join(rootDir, 'apis', 'polite-quote.ts'),
      `import { WaldeApi, WaldeInput, WaldeRuntime } from '${sdkEntry}';
export class PoliteQuote extends WaldeApi<undefined, { stopped: string }> {
  readonly runtime = WaldeRuntime.dedicated({ timeout: '1s' });
  readonly inputSchema = WaldeInput.none();
  async handler(): Promise<{ stopped: string }> {
    const { signal } = this.context;
    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    return { stopped: signal.reason.name };
  }
}
`,
      'utf8',
    );
    const port = await getFreePort();
    server = new WaldeDevServer({
      apisDirectory: path.join(rootDir, 'apis'),
      storesDirectory: path.join(rootDir, 'stores'),
      localStoreRoot: path.join(rootDir, '.walde/stores'),
      userPoolsDirectory: path.join(rootDir, 'user-pools'),
      localUserPoolRoot: path.join(rootDir, '.walde/user-pools'),
      environmentFile: path.join(rootDir, '.env.local'),
      port,
    });
    await server.start();

    const answer = await fetch(`http://127.0.0.1:${port}/_walde/api/polite-quote`);

    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ payload: { stopped: 'TimeoutError' } });
  });

  function writeApi(name: string, className: string, members: string[], body = 'return { ok: true };'): void {
    const sdkEntry = path.resolve(__dirname, '../../../../node.ts');
    fs.writeFileSync(path.join(rootDir, 'apis', `${name}.ts`), [
      `import { WaldeApi, WaldeInput, WaldeRuntime, WaldeStore } from '${sdkEntry}';`,
      "import { OrdersStore } from '../stores/orders';",
      `export class ${className} extends WaldeApi<undefined, unknown> {`,
      '  readonly inputSchema = WaldeInput.none();',
      ...members.map((member) => `  ${member}`),
      `  async handler(): Promise<unknown> { ${body} }`,
      '}',
    ].join('\n'), 'utf8');
  }

  async function serverOnFreePort(): Promise<{ port: number; server: WaldeDevServer }> {
    const port = await getFreePort();
    return {
      port,
      server: new WaldeDevServer({
        apisDirectory: path.join(rootDir, 'apis'),
        storesDirectory: path.join(rootDir, 'stores'),
        localStoreRoot: path.join(rootDir, '.walde/stores'),
        userPoolsDirectory: path.join(rootDir, 'user-pools'),
        localUserPoolRoot: path.join(rootDir, '.walde/user-pools'),
        environmentFile: path.join(rootDir, '.env.local'),
        port,
      }),
    };
  }

  function writeOrdersStore(): void {
    const sdkEntry = path.resolve(__dirname, '../../../../node.ts');
    fs.writeFileSync(path.join(rootDir, 'stores', 'orders.ts'), [
      `import { WaldeStore } from '${sdkEntry}';`,
      "export class OrdersStore extends WaldeStore<{ id: string }, 'id'> { readonly partitionKey = 'id' as const; }",
    ].join('\n'), 'utf8');
  }

  it('prints which tasks one Lambda will run, and refuses an operation the called task did not declare', async () => {
    writeOrdersStore();
    const runtime = "readonly runtime = WaldeRuntime.pooled('orders');";
    writeApi('list-orders', 'ListOrders', [runtime, 'readonly permissions = [OrdersStore.grant().read()];'],
      "const written = await (this.cloud().store(OrdersStore) as any).put({ id: '1' }).resolve(); return written.isErr() ? written.unwrapErr().constructor.name : 'written';");
    writeApi('put-order', 'PutOrder', [runtime, 'readonly permissions = [OrdersStore.grant().write()];']);
    writeApi('health', 'Health', []);
    const started = await serverOnFreePort();
    server = started.server;
    await server.start();

    const printed = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
    expect(printed.filter((line) => line.startsWith('Local runtime:'))).toEqual([
      'Local runtime: orders (pooled) puts list-orders and put-order in one Lambda once deployed',
    ]);
    const answer = await fetch(`http://127.0.0.1:${started.port}/_walde/api/list-orders`);
    expect(await answer.json()).toMatchObject({ payload: 'WaldeStoreAccessError' });
  });

  it('names the tasks that share containers, refuses two declarations of a pool, and runs neither in a container', async () => {
    const sdkEntry = path.resolve(__dirname, '../../../../node.ts');
    fs.mkdirSync(path.join(rootDir, 'tasks'), { recursive: true });
    const writeTask = (name: string, className: string, runtime: string): void => fs.writeFileSync(path.join(rootDir, 'tasks', `${name}.ts`), [
      `import { WaldeInput, WaldeRuntime, WaldeTask } from '${sdkEntry}';`,
      `export class ${className} extends WaldeTask<undefined, void> {`,
      '  readonly inputSchema = WaldeInput.none();',
      '  readonly triggers = [];',
      `  readonly runtime = ${runtime};`,
      '  async handler(): Promise<void> {}',
      '}',
    ].join('\n'), 'utf8');
    writeTask('draft-reply', 'DraftReply', "WaldeRuntime.containerPool('shared', { size: 'm1.medium' })");
    writeTask('sort-message', 'SortMessage', "WaldeRuntime.containerPool('shared', { size: 'm1.medium' })");
    const poolServer = async (): Promise<WaldeDevServer> => new WaldeDevServer({
      tasksDirectories: [path.join(rootDir, 'tasks')],
      storesDirectory: path.join(rootDir, 'stores'),
      localStoreRoot: path.join(rootDir, '.walde/stores'),
      userPoolsDirectory: path.join(rootDir, 'user-pools'),
      localUserPoolRoot: path.join(rootDir, '.walde/user-pools'),
      environmentFile: path.join(rootDir, '.env.local'),
      port: await getFreePort(),
    });
    server = await poolServer();
    await server.start();
    const printed = vi.mocked(console.log).mock.calls.map((call) => String(call[0]));
    expect(printed.filter((line) => line.startsWith('Local runtime:'))).toEqual(['Local runtime: shared (container pool) lets draft-reply, sort-message share containers once deployed']);
    expect(printed.filter((line) => line.startsWith('Local task: draft-reply'))).toEqual([expect.stringContaining('has no trigger and runs only as a step of a workflow')]);

    writeTask('sync-crm', 'SyncCrm', "WaldeRuntime.containerPool('shared', { size: 'm1.large' })");
    await expect((await poolServer()).start()).rejects.toThrow('The runtime "shared" is declared twice with different settings');
  });

  it('refuses to start when two tasks declare one runtime with different settings, as the push does', async () => {
    writeOrdersStore();
    writeApi('get-order', 'GetOrder', ["readonly runtime = WaldeRuntime.grouped('orders', { memory: 1024 });"]);
    writeApi('list-orders', 'ListOrders', ["readonly runtime = WaldeRuntime.grouped('orders');"]);
    await expect((await serverOnFreePort()).server.start()).rejects.toThrow(
      'The runtime "orders" is declared twice with different settings, by get-order (grouped, 1024 MB, 30 seconds) and list-orders (grouped, 512 MB, 30 seconds).',
    );
  });
});

/** Cloud APIs that take the raw request (#2078) or declare a path (#2045) under `walde dev`. */
describe('WaldeDevServer, the raw request and the paths of the APIs', () => {
  const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');
  let cloud: string;
  let server: WaldeDevServer | null = null;
  let port: number;

  const write = (file: string, body: string): void => {
    const filePath = path.join(cloud, 'src', file);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, `import { WaldeApi, WaldeForbiddenError, WaldeInput, WaldeTask, WaldeUserPool } from '${SDK_ENTRY}';\n${body}`);
  };
  const start = async (): Promise<void> => {
    port = await getFreePort();
    const starting = new WaldeDevServer({
      tasksDirectories: [path.join(cloud, 'src/tasks')],
      storesDirectory: path.join(cloud, 'src/stores'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
      port,
    });
    await starting.start();
    server = starting;
  };
  const post = async (route: string, body: Uint8Array | string, headers: Record<string, string> = {}): Promise<{ status: number; answer: any }> => {
    const response = await fetch(`http://127.0.0.1:${port}/_walde/api/${route}`, { method: 'POST', body: body as never, headers });
    return { status: response.status, answer: await response.json() };
  };

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    cloud = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-raw-'));
  });

  afterEach(async () => {
    await server?.stop();
    server = null;
    fs.rmSync(cloud, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('gives a raw API the exact bytes, the query string and the headers, and a JSON API what it had', async () => {
    write('tasks/hook.ts', `
import { createHmac } from 'node:crypto';
export class Hook extends WaldeApi {
  readonly inputSchema = WaldeInput.rawRequest();
  async handler(request) {
    const signature = request.header('X-Signature');
    if (!signature.isSome() || signature.value !== createHmac('sha256', 'key').update(request.body).digest('hex')) {
      throw new WaldeForbiddenError('the signature is not valid.');
    }
    return { hex: Buffer.from(request.body).toString('hex'), path: request.path, query: request.query, cookie: request.header('cookie').isSome() };
  }
}`);
    write('tasks/echo.ts', `
export class Echo extends WaldeApi {
  readonly inputSchema = WaldeInput.unknown();
  async handler(input) { return { input: input ?? null }; }
}`);
    await start();
    const { createHmac } = await import('node:crypto');
    const sign = (body: Uint8Array): string => createHmac('sha256', 'key').update(body).digest('hex');

    const bytes = new Uint8Array([0xff, 0x00, 0xfe, 0x0a]);
    expect(await post('hook?b=2&a=1&a=x%20y', bytes, { 'X-Signature': sign(bytes), Cookie: 'session=1' })).toEqual({
      status: 200,
      answer: { payload: { hex: 'ff00fe0a', path: '/_walde/api/hook', query: 'b=2&a=1&a=x%20y', cookie: false }, metadata: {} },
    });
    expect((await post('hook', bytes, { 'X-Signature': sign(new Uint8Array([1])) })).status).toBe(403);
    expect((await post('hook', '', { 'X-Signature': sign(new Uint8Array()) })).answer.payload.hex).toBe('');

    expect((await post('echo', '{"name":"Zoë"}')).answer.payload).toEqual({ input: { name: 'Zoë' } });
    expect((await post('echo', '')).answer.payload).toEqual({ input: null });
    expect(await post('echo', 'not json')).toMatchObject({ status: 400, answer: { metadata: { error: 'Invalid JSON body' } } });
  });

  it('serves an API at the path it declares alone, prints the paths, and writes them in the manifest (#2045)', async () => {
    write('tasks/stripe-webhook.ts', `
export class StripeWebhook extends WaldeApi {
  readonly path = 'webhooks/stripe';
  readonly inputSchema = WaldeInput.rawRequest();
  async handler(request) { return { text: request.text(), path: request.path, task: this.context.execution.taskName }; }
}`);
    write('tasks/health.ts', 'export class Health extends WaldeApi { readonly inputSchema = WaldeInput.none(); async handler() { return { up: true }; } }');
    await start();

    expect(await post('webhooks/stripe?x=1', '{ "a":  1 }')).toEqual({
      status: 200,
      answer: { payload: { text: '{ "a":  1 }', path: '/_walde/api/webhooks/stripe', task: 'stripe-webhook' }, metadata: {} },
    });
    for (const route of ['stripe-webhook', 'webhooks/stripe/', 'webhooks/Stripe', 'webhooks/stripe/extra', 'webhooks', '']) {
      expect([route, (await post(route, '{}')).status]).toEqual([route, 404]);
    }
    expect((await post('health', '')).status).toBe(200);

    const manifest = await (await fetch(`http://127.0.0.1:${port}/_walde/manifests/user-pools.json`)).json() as { apis: unknown };
    expect(manifest.apis).toEqual({
      health: { mode: 'public', pools: [], path: 'health' },
      'stripe-webhook': { mode: 'public', pools: [], path: 'webhooks/stripe' },
    });
    const printed = vi.mocked(console.log).mock.calls.map(([line]) => String(line));
    expect(printed.slice(printed.indexOf('Custom paths (1):')).slice(0, 2)).toEqual([
      'Custom paths (1):',
      '  stripe-webhook  /_walde/api/webhooks/stripe  public',
    ]);
  });

  it('refuses a path the push refuses, before it serves anything (#2045)', async () => {
    const api = (name: string, declared: string): string => `export class ${name} extends WaldeApi { readonly path = '${declared}'; readonly inputSchema = WaldeInput.none(); async handler() {} }`;
    write('tasks/one.ts', api('One', '/hooks/one'));
    await expect(start()).rejects.toThrow(/tasks\/one\.ts" declares the path "\/hooks\/one"; write only what follows \/_walde\/api\/, such as "webhooks\/stripe"\./);

    write('tasks/three.ts', api('Three', 'hooks/one'));
    write('tasks/four.ts', api('Four', 'hooks/one'));
    fs.rmSync(path.join(cloud, 'src/tasks/one.ts'));
    await expect(start()).rejects.toThrow(/The task files ".*four\.ts" and ".*three\.ts" both declare the path "hooks\/one"; give each API its own path\./);
  });

  it('refuses the declaration on an API for signed-in users and on a plain task', async () => {
    write('tasks/hook.ts', 'export class Hook extends WaldeApi { readonly inputSchema = WaldeInput.rawRequest(); async handler() {} }');
    write('user-pools/users.ts', 'export class UsersUserPool extends WaldeUserPool {}');
    await expect(start()).rejects.toThrow(/tasks\/hook\.ts" declares WaldeInput\.rawRequest\(\), but its auth rule is for signed-in users\./);

    fs.rmSync(path.join(cloud, 'src/tasks/hook.ts'));
    write('tasks/plain.ts', 'export class Plain extends WaldeTask { readonly inputSchema = WaldeInput.rawRequest(); readonly triggers = []; async handler() {} }');
    await expect(start()).rejects.toThrow(/tasks\/plain\.ts" declares WaldeInput\.rawRequest\(\), but it is not a Cloud API\./);
  });
});
