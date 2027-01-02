import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MakeWaldeWorkspace } from '@/sdk/make-walde-workspace';

import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');
const ZOD_ENTRY = path.resolve(__dirname, '../../../../../node_modules/zod/index.js');
const ANNA = { email: 'anna@example.com', name: 'Anna Rossi', language: 'it' };

/** Tools under `walde dev`: the check at the start, and the guarded route behind `walde tool run`. */
describe('WaldeDevServer: the local tools', () => {
  let root: string;
  let cloud: string;
  let server: WaldeDevServer | null = null;
  let port: number;
  const lines: string[] = [];

  function write(relativePath: string, source: string): void {
    const filePath = path.join(cloud, 'src', relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, source);
  }

  const ORDERS = `
import { WaldeStore } from '${SDK_ENTRY}';
export class OrdersStore extends WaldeStore {
  static readonly partitionKey = 'orderId';
}`;

  const GET_ORDER = `
import { WaldeTool, WaldeToolError } from '${SDK_ENTRY}';
import { z } from '${ZOD_ENTRY}';
import { OrdersStore } from '../stores/orders.ts';
export class GetOrder extends WaldeTool<{ orderId: string }, unknown> {
  readonly description = 'Returns the status of one order.';
  readonly inputSchema = z.object({ orderId: z.string() });
  readonly outputSchema = z.object({ status: z.string(), asker: z.string() });
  readonly permissions = [OrdersStore.grant().read().write()];
  async handler(input: { orderId: string }): Promise<unknown> {
    const orders = this.cloud().store(OrdersStore);
    if (input.orderId === '1042') {
      (await orders.put({ orderId: '1042', status: 'shipped' }).resolve()).unwrap();
    }
    const order = (await orders.get({ orderId: input.orderId }).resolve()).unwrap();
    if (order.isNone()) {
      throw new WaldeToolError('There is no order ' + input.orderId + '.');
    }
    const person = this.context.run.person;
    return { status: order.value.status, asker: person.isSome() ? person.value.email + ' ' + JSON.stringify(person.value.user) : 'nobody' };
  }
}`;

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => {
      lines.push(line);
    });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-tools-'));
    cloud = path.join(root, 'dev/cloud');
    fs.mkdirSync(path.join(cloud, 'src/tasks'), { recursive: true });
    port = await freePort();
    server = new WaldeDevServer({
      tasksDirectories: [path.join(cloud, 'src/tasks')],
      storesDirectory: path.join(cloud, 'src/stores'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
      port,
    });
  });

  afterEach(async () => {
    await server?.stop();
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  async function serveGetOrder(): Promise<void> {
    write('stores/orders.ts', ORDERS);
    write('tools/get-order.ts', GET_ORDER);
    await server?.start();
  }

  function post(tool: string, body: string, options: { header?: boolean; host?: string } = {}): Promise<Response> {
    return fetch(`http://${options.host ?? '127.0.0.1'}:${port}/_walde/dev/tools/${tool}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(options.header === false ? {} : { 'x-walde-dev': '1' }) },
      body,
    });
  }

  it('prints one line per tool and runs one against the local store, with the person given', async () => {
    await serveGetOrder();
    expect(lines.find((line) => line.startsWith('Local tool:'))).toMatch(
      /^Local tool: get_order {2}.*dev\/cloud\/src\/tools\/get-order\.ts {2}\(walde tool run get-order --data <json>\)$/,
    );
    const outcome = await MakeWaldeWorkspace().localTools({ port }).run({ toolName: 'get-order', data: { orderId: '1042' }, person: ANNA }).resolve();
    expect(outcome.unwrap()).toEqual({ kind: 'succeeded', output: { status: 'shipped', asker: 'anna@example.com undefined' }, durationMs: expect.any(Number) });
  });

  it.each([
    { scope: 'pool', pool: 'members', userId: '6f1c0f0e-5b0e-4c57-9d0f-3f9f5a1c2b7d' },
    { scope: 'walde', userId: '91b2c0f0-5b0e-4c57-9d0f-3f9f5a1c2b7d' },
  ] as const)('tells the tool who the person is: %j', async (user) => {
    await serveGetOrder();
    const outcome = await MakeWaldeWorkspace().localTools({ port }).run({ toolName: 'get-order', data: { orderId: '1042' }, person: { ...ANNA, user } }).resolve();
    expect(outcome.unwrap()).toMatchObject({ output: { asker: `anna@example.com ${JSON.stringify(user)}` } });
  });

  it.each(['u-1', null, { scope: 'pool', userId: 'u-1' }, { scope: 'site', userId: 'u-1' }, { scope: 'walde' }])('refuses a person whose user is %j', async (user) => {
    await serveGetOrder();
    const refused = await post('get-order', JSON.stringify({ input: { orderId: '1042' }, person: { ...ANNA, user } }));
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ code: 'invalid-body', error: 'The member "user" of the person must be { "scope": "walde", "userId" } or { "scope": "pool", "pool", "userId" }.' });
  });

  it('answers 200 with every other outcome, without the error itself', async () => {
    await serveGetOrder();
    const invalid = await post('get-order', JSON.stringify({ input: { orderId: 1042 }, person: null }));
    expect(invalid.status).toBe(200);
    expect(await invalid.json()).toMatchObject({ kind: 'invalid-input', issues: [{ path: ['orderId'] }] });
    const failed = await post('get-order', JSON.stringify({ input: { orderId: '7' }, person: null }));
    expect(await failed.json()).toEqual({
      kind: 'failed', message: 'There is no order 7.', shownToModel: 'There is no order 7.', durationMs: expect.any(Number),
    });
  });

  it('answers 404 for an unknown tool with the names, and 400 for a body it cannot read', async () => {
    await serveGetOrder();
    const unknown = await MakeWaldeWorkspace().localTools({ port }).run({ toolName: 'get-ordr', data: {}, person: null }).resolve();
    expect(unknown.unwrapErr()).toMatchObject({ message: 'No tool "get-ordr" in dev/cloud/src/tools. The tools are: get-order.' });
    expect((await post('get-order', 'not json')).status).toBe(400);
    expect((await post('get-order', JSON.stringify({ input: {}, person: { email: 'a@example.com' } }))).status).toBe(400);
  });

  it('refuses a call without the header, and sends no CORS header to anyone', async () => {
    await serveGetOrder();
    const body = JSON.stringify({ input: { orderId: '1042' }, person: ANNA });
    const refused = await post('get-order', body, { header: false });
    expect(refused.status).toBe(403);
    expect(refused.headers.get('access-control-allow-origin')).toBeNull();
    const preflight = await fetch(`http://127.0.0.1:${port}/_walde/dev/tools/get-order`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
    expect(preflight.status).toBe(403);
    expect(preflight.headers.get('access-control-allow-headers')).toBeNull();
    expect((await post('get-order', body)).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('refuses a page whose domain resolves to this machine, header included', async () => {
    await serveGetOrder();
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const request = http.request({
        host: '127.0.0.1', port, method: 'POST', path: '/_walde/dev/tools/get-order',
        headers: { Host: `evil.example:${port}`, 'x-walde-dev': '1' },
      }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on('error', reject);
      request.end(JSON.stringify({ input: { orderId: '1042' }, person: ANNA }));
    });
    expect(status).toBe(403);
  });

  const external = Object.values(os.networkInterfaces()).flat().find((entry) => entry !== undefined && entry.family === 'IPv4' && !entry.internal);
  it.runIf(external !== undefined)('refuses a call from another address, header included', async () => {
    await serveGetOrder();
    const response = await post('get-order', JSON.stringify({ input: {}, person: null }), { host: external?.address });
    expect(response.status).toBe(403);
  });

  it('refuses to start with a tool the push would refuse', async () => {
    write('tools/skill.ts', 'export const nothing = 1;');
    await expect(server?.start()).rejects.toThrow(/^dev\/cloud\/src\/tools\/skill\.ts: The tool name "skill" is reserved\./);
  });

  it('refuses to start with a tool that grants a store the project does not define', async () => {
    write('lib/orders.ts', ORDERS);
    write('tools/get-order.ts', GET_ORDER.replace('../stores/orders.ts', '../lib/orders.ts'));
    await expect(server?.start()).rejects.toThrow(/"dev\/cloud\/src\/tools\/get-order\.ts" grants the store "orders", which the stores directory does not define/);
  });
});
