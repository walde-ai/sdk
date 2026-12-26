import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FeedParams } from '@/sdk/domain/entities/feed-address';
import type { WaldeFeedSubscription } from '@/sdk/domain/entities/feed-subscription';
import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import type { LocalFeedMessageDocument } from '@/sdk/domain/ports/out/local-feed-client';
import { LocalFeedHttpClient, LOCAL_FEEDS_ROUTE_PREFIX } from '@/sdk/infra/adapters/local-feed-http-client';
import type { FrontendFeed } from '@/sdk/infra/futures/frontend-feed';
import type { WaldeFuture } from '@/sdk/infra/futures/walde-future';
import { MakeWalde } from '@/sdk/make-walde';
import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

const POOL = `
import { WaldeUserPool } from '${SDK_ENTRY}';
export class CustomersUserPool extends WaldeUserPool {
  static readonly selfSignUp = WaldeUserPool.SELF_SIGN_UP_ENABLED;
}`;

/** A schema of one enumerated or free string field, so the temporary project needs no zod. */
const STRING_FIELD = `
const stringField = (name: string, allowed: readonly string[] | null) => ({
  safeParse: (raw: unknown) => {
    const value = (raw as Record<string, unknown> | undefined)?.[name];
    if (typeof raw !== 'object' || raw === null) {
      return { success: false as const, error: { issues: [{ path: [], message: 'Invalid input: expected object' }] } };
    }
    return typeof value === 'string' && (allowed === null || allowed.includes(value))
      ? { success: true as const, data: { [name]: value } }
      : { success: false as const, error: { issues: [{ path: [name], message: 'Invalid option: expected one of "paid"|"shipped"' }] } };
  },
});`;

const ANNOUNCEMENTS = `
import { WaldeAuth, WaldeFeed, WaldeInput } from '${SDK_ENTRY}';
${STRING_FIELD}
export class Announcements extends WaldeFeed {
  readonly params = WaldeInput.none();
  readonly message = stringField('text', null);
  readonly auth = WaldeAuth.public();
}`;

/** Admits the owner of an order, whose id starts with the user's. */
const ORDER_STATUS = `
import { WaldeAuth, WaldeFeed } from '${SDK_ENTRY}';
import { CustomersUserPool } from '../user-pools/customers.ts';
${STRING_FIELD}
export class OrderStatus extends WaldeFeed {
  readonly params = stringField('orderId', null);
  readonly message = stringField('status', ['paid', 'shipped']);
  readonly auth = WaldeAuth.pool(CustomersUserPool);
  async authorize({ user, params }: { user: { id: string }; params: { orderId: string } }): Promise<boolean> {
    return params.orderId.startsWith(user.id);
  }
}`;

const SHIP_ORDER = `
import { WaldeApi, WaldeAuth } from '${SDK_ENTRY}';
import { OrderStatus } from '../feeds/order-status.ts';
export class ShipOrder extends WaldeApi<{ orderId: string }, unknown> {
  readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as { orderId: string } }) };
  readonly auth = WaldeAuth.public();
  readonly permissions = [OrderStatus.grant().publish()];
  async handler(input: { orderId: string }): Promise<unknown> {
    const published = await this.cloud().feed(OrderStatus, { orderId: input.orderId }).publish({ status: 'shipped' }).resolve();
    return published.isOk() ? published.unwrap() : { error: published.unwrapErr().message };
  }
}`;

/**
 * Feeds under `walde dev` (spec issues/2026-12-22-walde-reactivity, parts 1
 * to 3), from the project's files to a page: the page is the SDK's own
 * client over a real socket, and the gate is the one a deployed site runs.
 */
describe('WaldeDevServer: the local feeds', () => {
  let root: string;
  let cloud: string;
  let server: WaldeDevServer | null = null;
  let port: number;
  const lines: string[] = [];
  const subscriptions: WaldeFeedSubscription[] = [];

  // The first load of the SDK's entry takes seconds, and belongs to no test.
  beforeAll(async () => {
    await import(SDK_ENTRY);
  }, 60_000);

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => {
      lines.push(line);
    });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-feeds-'));
    cloud = path.join(root, 'dev/cloud');
    fs.mkdirSync(path.join(cloud, 'src/tasks'), { recursive: true });
    port = await freePort();
  });

  afterEach(async () => {
    for (const subscription of subscriptions.splice(0)) {
      subscription.unsubscribe();
    }
    await server?.stop();
    server = null;
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function write(relativePath: string, source: string): void {
    const filePath = path.join(cloud, 'src', relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, source);
  }

  function writeProject(): void {
    write('user-pools/customers.ts', POOL);
    write('feeds/announcements.ts', ANNOUNCEMENTS);
    write('feeds/order-status.ts', ORDER_STATUS);
    write('tasks/ship-order.ts', SHIP_ORDER);
  }

  async function start(): Promise<void> {
    server = new WaldeDevServer({
      tasksDirectories: [path.join(cloud, 'src/tasks')],
      storesDirectory: path.join(cloud, 'src/stores'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
      port,
    });
    await server.start();
  }

  function page(): WaldeFuture {
    const items = new Map<string, string>();
    return MakeWalde({
      url: `http://localhost:${port}`,
      authStorage: {
        getItem: (key) => items.get(key) ?? null,
        setItem: (key, value) => void items.set(key, value),
        removeItem: (key) => void items.delete(key),
      },
    });
  }

  /** The registry of this package names no feed, so a page here names one without its types. */
  function feedOf(walde: WaldeFuture, name: string, params: FeedParams = {}): FrontendFeed<Record<string, unknown>> {
    return (walde.feed as unknown as (name: string, params: FeedParams) => FrontendFeed<Record<string, unknown>>).call(walde, name, params);
  }

  function listen(walde: WaldeFuture, name: string, params: FeedParams = {}): string[] {
    const heard: string[] = [];
    subscriptions.push(feedOf(walde, name, params)
      .onSync(({ reason }) => heard.push(`sync:${reason}`))
      .onState((state) => heard.push(state))
      .onError((error) => heard.push(`error:${error.reason}`))
      .subscribe((message) => heard.push(JSON.stringify(message))));
    return heard;
  }

  async function until(ready: () => boolean): Promise<void> {
    for (let turn = 0; turn < 600 && !ready(); turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(ready()).toBe(true);
  }

  /** Signs a new customer up and in, with the code the server prints. */
  async function signedIn(email: string): Promise<{ readonly walde: WaldeFuture; readonly userId: string }> {
    const walde = page();
    const user = walde.auth().user({ email });
    (await user.password('Correct-horse-9').signUp().resolve()).unwrap();
    const code = lines.map((line) => /\b(\d{6})\b/.exec(line)?.[1]).filter((found) => found !== undefined).pop() ?? '';
    (await user.code(code).confirm().resolve()).unwrap();
    const outcome = (await user.password('Correct-horse-9').signIn().resolve()).unwrap();
    if (outcome.status !== 'signed-in') {
      throw new Error(`The local sign-in answered ${outcome.status}`);
    }
    return { walde, userId: outcome.user.id };
  }

  async function shipOrder(orderId: string): Promise<{ readonly id: string }> {
    const response = await fetch(`http://localhost:${port}/_walde/api/ship-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId }),
    });
    return ((await response.json()) as { payload: { id: string } }).payload;
  }

  const terminal = (): LocalFeedHttpClient => new LocalFeedHttpClient({
    baseUrl: `http://localhost:${port}`,
    fetchImpl: async (input, init) => await fetch(input, init as RequestInit),
  });

  it('prints who may listen to which feed, and publishes the manifest a deployed site has', async () => {
    writeProject();
    await start();

    expect(lines).toContain('Feeds: announcements (public), order-status (customers)');
    const response = await fetch(`http://localhost:${port}/_walde/manifests/feeds.json`);
    expect(await response.json()).toEqual({
      apiVersion: '2026-12-22',
      httpHost: `localhost:${port}`,
      realtimeUrl: `ws://localhost:${port}/_walde/dev/feeds/realtime`,
      feeds: [{ name: 'announcements', mode: 'public', pools: [] }, { name: 'order-status', mode: 'required', pools: ['customers'] }],
    });
  });

  it('serves an empty manifest and prints no line for a project without feeds', async () => {
    await start();

    expect(lines.some((line) => line.startsWith('Feeds:'))).toBe(false);
    const response = await fetch(`http://localhost:${port}/_walde/manifests/feeds.json`);
    expect(await response.json()).toEqual({ apiVersion: '2026-12-22', httpHost: '', realtimeUrl: '', feeds: [] });
    const heard = listen(page(), 'announcements');
    await until(() => heard.length === 3);
    expect(heard).toEqual(['connecting', 'disconnected', 'error:unknown-feed']);
  });

  it('delivers what an API publishes to the page of the order\'s owner, and refuses another customer', async () => {
    writeProject();
    await start();
    const owner = await signedIn('ada@example.com');
    const other = await signedIn('bob@example.com');
    const orderId = `${owner.userId}-o-42`;

    const heard = listen(owner.walde, 'order-status', { orderId });
    const refused = listen(other.walde, 'order-status', { orderId });
    await until(() => heard.includes('sync:first') && refused.length === 3);
    const { id } = await shipOrder(orderId);
    await until(() => heard.length === 4);

    expect(heard).toEqual(['connecting', 'connected', 'sync:first', '{"status":"shipped"}']);
    expect(refused).toEqual(['connecting', 'disconnected', 'error:refused']);
    expect(lines).toContain(`[feed] order-status subscribed by ${owner.userId}`);
    expect(lines).toContain('[feed] order-status refused: authorize returned false');
    expect(lines).toContain(`[feed] order-status published ${id} to 1 subscription`);
    expect(JSON.stringify(lines)).not.toContain('"status":"shipped"');
  }, 20_000);

  it('ends the subscription of a visitor without a session, and of a user who signs out', async () => {
    writeProject();
    await start();
    const owner = await signedIn('ada@example.com');
    const visitor = listen(page(), 'order-status', { orderId: 'o-1' });
    const heard = listen(owner.walde, 'order-status', { orderId: `${owner.userId}-o-1` });
    await until(() => heard.includes('sync:first') && visitor.length === 3);
    expect(visitor).toEqual(['connecting', 'disconnected', 'error:unauthenticated']);

    (await owner.walde.auth().session().signOut().resolve()).unwrap();
    await until(() => heard.includes('error:unauthenticated'));
    expect(heard).toEqual(['connecting', 'connected', 'sync:first', 'disconnected', 'error:unauthenticated']);
  }, 20_000);

  it('reports a gap to a page when the server restarts', async () => {
    writeProject();
    await start();
    const heard = listen(page(), 'announcements');
    await until(() => heard.includes('sync:first'));
    await server?.stop();
    await until(() => heard.includes('reconnecting'));
    await start();
    await until(() => heard.includes('sync:gap'));

    expect(heard).toEqual(['connecting', 'connected', 'sync:first', 'reconnecting', 'connected', 'sync:gap']);
  }, 20_000);

  it('throws at the call for parameters no stream can be named with', () => {
    expect(() => feedOf(page(), 'order-status', { orderId: { nested: true } } as unknown as FeedParams)).toThrow(WaldeValidationError);
    expect(() => feedOf(page(), 'order-status', { orderId: 'o'.repeat(1_100) })).toThrow(/over the 1024 a feed allows/);
  });

  describe('what the push would refuse', () => {
    it('refuses a private feed with parameters and no check', async () => {
      write('user-pools/customers.ts', POOL);
      write('feeds/order-status.ts', ORDER_STATUS.replace(/ {2}async authorize[\s\S]*?\n {2}}\n/, ''));
      await expect(start()).rejects.toThrow('dev/cloud/src/feeds/order-status.ts: feed "order-status" is private and has parameters, so it must say who may use which.');
    });

    it('refuses a grant of a feed the project does not declare', async () => {
      writeProject();
      write('feeds/unused.ts', ANNOUNCEMENTS.replace('class Announcements', 'class Unused'));
      write('helpers/order-status.ts', ORDER_STATUS.replace('class OrderStatus', 'class OldStatus'));
      write('tasks/ship-order.ts', SHIP_ORDER.replace(/OrderStatus/g, 'OldStatus').replace('../feeds/order-status.ts', '../helpers/order-status.ts'));
      await expect(start()).rejects.toThrow(/feed "old-status"/);
    });

    it('refuses a grant of a feed\'s authorize that the project does not declare', async () => {
      writeProject();
      write('helpers/orders.ts', `import { WaldeStore } from '${SDK_ENTRY}';\nexport class OrdersStore extends WaldeStore {}`);
      write('feeds/order-status.ts', ORDER_STATUS
        .replace("import { CustomersUserPool }", "import { OrdersStore } from '../helpers/orders.ts';\nimport { CustomersUserPool }")
        .replace('  async authorize', '  readonly permissions = [OrdersStore.grant().read()];\n  async authorize'));
      await expect(start()).rejects.toThrow(/dev\/cloud\/src\/feeds\/order-status\.ts.*the store "orders"/);
    });

    it('refuses a task under the name of the gate', async () => {
      write('tasks/walde-feed-gate.ts', SHIP_ORDER);
      await expect(start()).rejects.toThrow('the task name "walde-feed-gate" is reserved to the platform.');
    });

    it('refuses a task under a name of the tasks of agents', async () => {
      write('tasks/walde-chat-support.ts', SHIP_ORDER);
      await expect(start()).rejects.toThrow('task names that start with "walde-chat-" or "walde-step-" are reserved to the platform.');
    });
  });

  describe('the terminal', () => {
    it('publishes to the pages that listen, and says to how many', async () => {
      writeProject();
      await start();
      const heard = listen(page(), 'announcements');
      await until(() => heard.includes('sync:first'));

      const published = await terminal().publish({ feed: 'announcements', params: null, message: { text: 'Hello' }, port });
      await until(() => heard.length === 4);

      expect(published).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), publishedAt: expect.stringMatching(/^\d{4}-.*Z$/), subscriptions: 1 });
      expect(heard[3]).toBe('{"text":"Hello"}');
      expect((await terminal().publish({ feed: 'order-status', params: { orderId: 'o-1' }, message: { status: 'paid' }, port })).subscriptions).toBe(0);
    });

    it.each([
      ['an unknown feed', { feed: 'order-statuz', params: null, message: { status: 'paid' } }, 'This project declares no feed named \'order-statuz\'. Feeds: announcements, order-status.', 'unknown-feed'],
      ['missing parameters', { feed: 'order-status', params: null, message: { status: 'paid' } }, 'Feed \'order-status\' has parameters; pass --params with a JSON object.', 'params-required'],
      ['parameters the feed refuses', { feed: 'announcements', params: { a: 1 }, message: { text: 'a' } }, 'Feed \'announcements\' refused the parameters: it takes no parameters', 'params-invalid'],
      ['a message the schema refuses', { feed: 'order-status', params: { orderId: 'o-1' }, message: { status: 'lost' } }, 'Feed \'order-status\' refused the message: status (Invalid option: expected one of "paid"|"shipped")', 'message-invalid'],
    ])('names %s', async (_case, request, message, code) => {
      writeProject();
      await start();
      const refused = await terminal().publish({ ...request, port }).then(() => null, (error: unknown) => error);

      expect(refused).toBeInstanceOf(WaldeValidationError);
      expect((refused as WaldeValidationError).message).toBe(message);
      expect((refused as WaldeValidationError).details).toMatchObject({ code });
    });

    it('answers 400 for a body that is no publication, and 404 for another path', async () => {
      writeProject();
      await start();
      const url = `http://localhost:${port}${LOCAL_FEEDS_ROUTE_PREFIX}announcements`;

      expect((await fetch(`${url}/messages`, { method: 'POST', body: 'no json' })).status).toBe(400);
      expect((await fetch(`${url}/messages`, { method: 'POST', body: '{"message":5}' })).status).toBe(400);
      expect((await fetch(`${url}/messages`, { method: 'DELETE' })).status).toBe(404);
      expect((await fetch(url)).status).toBe(404);
    });

    it('listens to every stream of a feed or to one, until it is told to stop', async () => {
      writeProject();
      await start();
      const every: LocalFeedMessageDocument[] = [];
      const one: LocalFeedMessageDocument[] = [];
      const stop = new AbortController();
      let listening = 0;
      const request = { feed: 'order-status', port, onListening: () => { listening += 1; }, signal: stop.signal };
      const ended = Promise.all([
        terminal().listen({ ...request, params: null, onMessage: (message) => every.push(message) }),
        terminal().listen({ ...request, params: { orderId: 'o-2' }, onMessage: (message) => one.push(message) }),
      ]);
      await until(() => listening === 2);

      const first = await terminal().publish({ feed: 'order-status', params: { orderId: 'o-1' }, message: { status: 'paid' }, port });
      const { id } = await shipOrder('o-2');
      await until(() => every.length === 2 && one.length === 1);
      expect(first.subscriptions).toBe(1);
      expect(every[0]).toEqual({ id: first.id, publishedAt: first.publishedAt, params: { orderId: 'o-1' }, message: { status: 'paid' } });
      expect(one[0]).toMatchObject({ id, params: { orderId: 'o-2' }, message: { status: 'shipped' } });

      stop.abort();
      await ended;
      let left = 2;
      for (let turn = 0; turn < 200 && left > 0; turn += 1) {
        left = (await terminal().publish({ feed: 'order-status', params: { orderId: 'o-2' }, message: { status: 'paid' }, port })).subscriptions;
      }
      expect(left).toBe(0);
    });

    it('refuses to listen to an unknown feed, and to parameters the feed refuses', async () => {
      writeProject();
      await start();
      const request = { port, onListening: () => undefined, onMessage: () => undefined, signal: new AbortController().signal };

      await expect(terminal().listen({ ...request, feed: 'gone', params: null })).rejects.toThrow('This project declares no feed named \'gone\'. Feeds: announcements, order-status.');
      await expect(terminal().listen({ ...request, feed: 'announcements', params: { a: 1 } })).rejects.toThrow('Feed \'announcements\' refused the parameters: it takes no parameters');
    });

    it('says that walde dev stopped, and that it does not run', async () => {
      writeProject();
      await start();
      let listening = false;
      const ended = terminal().listen({ feed: 'announcements', params: null, port, onListening: () => { listening = true; }, onMessage: () => undefined, signal: new AbortController().signal }).then(() => null, (error: unknown) => error);
      await until(() => listening);
      await server?.stop();
      server = null;

      expect(((await ended) as Error).message).toBe('walde dev stopped.');
      const refused = await terminal().publish({ feed: 'announcements', params: null, message: { text: 'a' }, port }).then(() => null, (error: unknown) => error);
      expect(refused).toBeInstanceOf(WaldeConfigurationError);
      expect((refused as Error).message).toBe(`walde dev is not running on port ${port}. Start it with: walde dev`);
    });
  });
});
