import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeStripe, LIVE_KEY, TEST_KEY, eventOf } from '../stripe/__tests__/fake-stripe';
import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

/** By absolute paths: a task file outside the package imports them from here. */
const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');
const STRIPE_ENTRY = require.resolve('stripe');

const FULFIL_ORDER = `
import Stripe from '${STRIPE_ENTRY}';
import { WaldeStripe, WaldeTask, WaldeTrigger } from '${SDK_ENTRY}';
import type { EventTriggerSource, WaldeStripeEvent } from '${SDK_ENTRY}';

const Paid = WaldeStripe.event('checkout.session.completed');

export class FulfilOrder extends WaldeTask<WaldeStripeEvent, void, EventTriggerSource<WaldeStripeEvent>> {
  readonly inputSchema = Paid.payload;
  readonly triggers = [WaldeTrigger.event('on-paid', Paid)];
  readonly permissions = [WaldeStripe.grant().read()] as const;

  async handler(event: WaldeStripeEvent): Promise<void> {
    if (event.metadata.order === 'none') throw new Error('No such order');
    const session = await this.cloud().stripe(Stripe).checkout.sessions.retrieve(event.objectId);
    this.context.logger.info('order.read', { id: session.id, event: this.context.event.id });
  }
}`;

describe('WaldeDevServer: Stripe', () => {
  let root: string;
  let fake: FakeStripe;
  let stripeServer: http.Server;
  let server: WaldeDevServer | null = null;
  const lines: string[] = [];

  // The first load of the SDK's entry takes seconds, and belongs to no test.
  beforeAll(async () => {
    await import(SDK_ENTRY);
  }, 60_000);

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-stripe-'));
    fs.mkdirSync(path.join(root, 'dev/cloud/src/tasks'), { recursive: true });
    fake = new FakeStripe();
    fake.now = Math.floor(Date.now() / 1_000);
    stripeServer = http.createServer(async ({ method, url, headers }, response) => {
      const answer = await fake.fetchImpl(`http://stripe.test${url}`, { method, headers: headers as Record<string, string> });
      response.writeHead(answer.status, { date: answer.headers.get('date')! });
      response.end(await answer.text());
    });
    await new Promise<void>((resolve) => stripeServer.listen(0, '127.0.0.1', resolve));
  });
  afterEach(async () => {
    await server?.stop();
    server = null;
    stripeServer.closeAllConnections();
    await new Promise((resolve) => stripeServer.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const start = async (environment: string): Promise<void> => {
    const cloud = path.join(root, 'dev/cloud');
    fs.writeFileSync(path.join(cloud, 'src/tasks/fulfil-order.ts'), FULFIL_ORDER);
    fs.writeFileSync(path.join(cloud, '.env.local'), environment);
    server = new WaldeDevServer({
      port: await freePort(),
      tasksDirectories: [path.join(cloud, 'src/tasks'), path.join(cloud, 'src/apis')],
      storesDirectory: path.join(cloud, 'src/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
      stripeAddress: `http://127.0.0.1:${(stripeServer.address() as AddressInfo).port}`,
    });
    await server.start();
  };
  const ofStripe = (): readonly string[] => lines.filter((line) => /stripe:/i.test(line) || line.startsWith('[stripe]'));

  it('runs the task of a payment, which reads it with the key of the file, and says what came of it', async () => {
    fake.events = [
      eventOf('evt_2', fake.now + 60, { object: { id: 'cs_2', object: 'checkout.session', metadata: { order: 'none' } } }),
      eventOf('evt_1', fake.now + 59),
    ];
    await start(`STRIPE_SECRET_KEY=${TEST_KEY}\n`);
    await vi.waitFor(() => expect(ofStripe()).toHaveLength(3), { timeout: 5_000 });
    expect(ofStripe()).toEqual([
      'Stripe: test account Panificio Borvano, 1 task receives its events',
      expect.stringMatching(/^\[stripe\] checkout\.session\.completed evt_1 -> fulfil-order: succeeded in \d+ ms$/),
      expect.stringMatching(/^\[stripe\] checkout\.session\.completed evt_2 -> fulfil-order: failed: No such order/),
    ]);
    expect(fake.asked.filter(({ path: asked }) => asked.startsWith('/v1/checkout'))).toMatchObject([{ method: 'GET', path: '/v1/checkout/sessions/cs_evt_1', headers: { authorization: `Bearer ${TEST_KEY}` } }]);
    expect(lines.some((line) => line.includes('"event":"evt_1"'))).toBe(true);
    expect(lines.join('\n')).not.toContain(TEST_KEY);
    expect(lines.filter((line) => line.startsWith('[event]'))).toEqual([]);
  });

  it('does not start with a live key', async () => {
    await expect(start(`STRIPE_SECRET_KEY=${LIVE_KEY}\n`)).rejects.toThrow('STRIPE_SECRET_KEY is a live key. walde dev only accepts a test key.');
    expect(fake.asked).toEqual([]);
    expect(lines.join('\n')).not.toContain(LIVE_KEY);
  });
});
