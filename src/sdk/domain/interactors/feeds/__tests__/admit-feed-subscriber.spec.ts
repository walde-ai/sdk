import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import { FEED_GENERATION_SECONDS, feedChannelPath, feedGenerationAt, type FeedParams } from '@/sdk/domain/entities/feed-address';
import { WaldeFeed, type WaldeFeedClass, type WaldeFeedSubscriber } from '@/sdk/domain/entities/feed';
import { encodeFeedToken } from '@/sdk/domain/entities/feed-token';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeUserGroup } from '@/sdk/domain/entities/user-group';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import type { AdmitFeedSubscriber, FeedAdmission } from '@/sdk/domain/interactors/feeds/admit-feed-subscriber';
import type { IUserPoolConfigSource, RuntimeUserPoolConfig } from '@/sdk/domain/ports/out/user-pool-config-source';
import { LocalSigningKeys } from '@/sdk/infra/dev/auth/local-signing-keys';
import { makeFeedAdmission } from '@/sdk/infra/runtime/feed-gate-handler';

class UsersUserPool extends WaldeUserPool {
  static readonly default = true;
  static readonly groups = { staff: WaldeUserGroup.group() };
}

class PartnersUserPool extends WaldeUserPool {}

const MessageSchema = z.object({ text: z.string() });
const OrderParams = z.object({ orderId: z.string().min(1) });

/** What the last `authorize` received, and what it answers. */
const seen: { subscriber: unknown; answer: () => unknown } = { subscriber: undefined, answer: () => true };

class Announcements extends WaldeFeed {
  readonly params = WaldeInput.none();
  readonly message = MessageSchema;
  readonly auth = WaldeAuth.public();
}

class Tickers extends WaldeFeed {
  readonly params = z.object({ symbol: z.string() });
  readonly message = MessageSchema;
  readonly auth = WaldeAuth.public();
}

class OrderStatus extends WaldeFeed {
  readonly params = OrderParams;
  readonly message = MessageSchema;
  readonly auth = WaldeAuth.pool(UsersUserPool);

  async authorize(subscriber: WaldeFeedSubscriber<OrderStatus>): Promise<boolean> {
    seen.subscriber = subscriber;
    return await (seen.answer() as Promise<boolean>);
  }
}

class StaffBoard extends WaldeFeed {
  readonly params = z.object({ board: z.string() });
  readonly message = MessageSchema;
  readonly auth = WaldeAuth.groups('staff');
  readonly authorize = WaldeFeed.ANY_PARAMS;
}

class Lobby extends WaldeFeed {
  readonly params = WaldeInput.none();
  readonly message = MessageSchema;
  readonly auth = WaldeAuth.optional();

  async authorize(subscriber: WaldeFeedSubscriber<Lobby>): Promise<boolean> {
    seen.subscriber = subscriber;
    return true;
  }
}

const FEEDS: readonly WaldeFeedClass[] = [Announcements, Tickers, OrderStatus, StaffBoard, Lobby];
const PRIVATE_FEEDS: readonly WaldeFeedClass[] = [OrderStatus, StaffBoard];

/** Four hundred seconds into a generation, so the next one is not open yet. */
const NOW_MS = 1_800_000_000_000 + 400_000;
const GENERATION = feedGenerationAt(NOW_MS);

describe('AdmitFeedSubscriber', () => {
  let root: string;
  let keys: LocalSigningKeys;

  const configs: Record<string, RuntimeUserPoolConfig> = Object.fromEntries(['users', 'partners', 'strangers'].map((name) => [name, {
    name,
    userPoolId: `local_${name}`,
    region: 'local',
    issuer: `http://localhost:4000/_walde/auth/${name}`,
    clientId: `${name}-client`,
  }]));
  const configSource: IUserPoolConfigSource = {
    getPool: (name: string): RuntimeUserPoolConfig => configs[name],
  };

  async function idToken(options: {
    pool?: string;
    groups?: readonly string[];
    expiresInSeconds?: number;
    signedBy?: string;
  } = {}): Promise<string> {
    const pool = options.pool ?? 'users';
    const key = await keys.getSigningKey(pool, 'id');
    const signer = await keys.getSigningKey(options.signedBy ?? pool, 'id');
    const now = Math.floor(NOW_MS / 1000);
    const claims = {
      sub: 'user-1',
      iss: configs[pool].issuer,
      aud: configs[pool].clientId,
      token_use: 'id',
      auth_time: now,
      iat: now,
      exp: now + (options.expiresInSeconds ?? 3600),
      'cognito:username': 'ada',
      email: 'ada@example.com',
      email_verified: true,
      ...(options.groups === undefined ? {} : { 'cognito:groups': options.groups }),
    };
    const input = [{ alg: 'RS256', kid: key.kid }, claims]
      .map((part) => Buffer.from(JSON.stringify(part), 'utf8').toString('base64url'))
      .join('.');
    return `${input}.${crypto.sign('RSA-SHA256', Buffer.from(input, 'utf8'), signer.privateKey).toString('base64url')}`;
  }

  function admission(feeds: readonly WaldeFeedClass[] = FEEDS): AdmitFeedSubscriber {
    return makeFeedAdmission(
      { feeds, userPools: [UsersUserPool, PartnersUserPool] },
      {
        configSource,
        keySource: {
          getKey: async ({ poolName, kid }) => {
            const { keys: published } = await keys.jwks(poolName);
            return published.find((jwk) => jwk.kid === kid) ?? null;
          },
        },
      },
    );
  }

  async function subscribe(request: {
    feed: string;
    params?: FeedParams;
    token?: string;
    /** The parameters of the path, when they are not the token's. */
    pathParams?: FeedParams;
    path?: string;
    generation?: number;
  }): Promise<FeedAdmission> {
    const params = request.params ?? {};
    return await admission().execute({
      operation: 'subscribe',
      feed: request.feed,
      path: request.path ?? feedChannelPath({
        feed: request.feed,
        generation: request.generation ?? GENERATION,
        params: request.pathParams ?? params,
      }),
      token: encodeFeedToken({ idToken: request.token ?? '', params }),
    });
  }

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-admit-feed-spec-'));
    keys = new LocalSigningKeys({ localUserPoolRoot: root });
    await Promise.all(['users', 'partners', 'strangers'].map((pool) => keys.ensurePoolKeys(pool)));
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW_MS });
    seen.subscriber = undefined;
    seen.answer = () => true;
    return () => vi.useRealTimers();
  });

  describe('a connection', () => {
    const connect = async (token: string, feeds?: readonly WaldeFeedClass[]): Promise<FeedAdmission> =>
      await admission(feeds).execute({ operation: 'connect', feed: '', path: '', token });

    it('admits a user of any pool of the site', async () => {
      expect(await connect(encodeFeedToken({ idToken: await idToken({ pool: 'partners' }), params: {} }), PRIVATE_FEEDS))
        .toEqual({ kind: 'admitted', callerId: 'user-1' });
    });

    it('admits a caller without a user only when a feed takes one', async () => {
      const anonymous = encodeFeedToken({ idToken: '', params: {} });
      expect(await connect(anonymous)).toEqual({ kind: 'admitted', callerId: '' });
      expect(await connect(anonymous, [...PRIVATE_FEEDS, Lobby])).toMatchObject({ kind: 'admitted' });
      expect(await connect(anonymous, PRIVATE_FEEDS)).toMatchObject({ kind: 'refused', reason: 'unauthenticated' });
    });

    it('refuses a token it cannot read, an expired one, and one signed by another pool, even on a public site', async () => {
      expect(await connect('not a token')).toMatchObject({ kind: 'refused', reason: 'token-malformed' });
      expect(await connect(encodeFeedToken({ idToken: await idToken({ expiresInSeconds: -1 }), params: {} })))
        .toMatchObject({ kind: 'refused', reason: 'unauthenticated' });
      expect(await connect(encodeFeedToken({ idToken: await idToken({ signedBy: 'strangers' }), params: {} })))
        .toMatchObject({ kind: 'refused', reason: 'unauthenticated' });
      expect(await connect(encodeFeedToken({ idToken: await idToken({ pool: 'strangers' }), params: {} })))
        .toMatchObject({ kind: 'refused', reason: 'unauthenticated' });
    });
  });

  describe('a subscription, by the rule of its feed', () => {
    it('admits anyone to a public feed, with and without parameters', async () => {
      expect(await subscribe({ feed: 'announcements' })).toEqual({ kind: 'admitted', callerId: '' });
      expect(await subscribe({ feed: 'tickers', params: { symbol: 'WLD' } })).toEqual({ kind: 'admitted', callerId: '' });
    });

    it('asks authorize for a signed-in user, with the user and the parsed parameters', async () => {
      expect(await subscribe({ feed: 'order-status', params: { orderId: 'o-1' }, token: await idToken() }))
        .toEqual({ kind: 'admitted', callerId: 'user-1' });
      expect(seen.subscriber).toMatchObject({ user: { id: 'user-1', pool: 'users' }, params: { orderId: 'o-1' } });
    });

    it('refuses a private feed without a user, and to a user of another pool', async () => {
      expect(await subscribe({ feed: 'order-status', params: { orderId: 'o-1' } }))
        .toMatchObject({ kind: 'refused', reason: 'unauthenticated' });
      expect(await subscribe({ feed: 'order-status', params: { orderId: 'o-1' }, token: await idToken({ pool: 'partners' }) }))
        .toMatchObject({ kind: 'refused', reason: 'unauthenticated' });
      expect(seen.subscriber).toBeUndefined();
    });

    it('admits a member of the group to any parameters, and refuses the others', async () => {
      const board = { feed: 'staff-board', params: { board: 'b-1' } };
      expect(await subscribe({ ...board, token: await idToken({ groups: ['staff'] }) })).toMatchObject({ kind: 'admitted' });
      expect(await subscribe({ ...board, token: await idToken() }))
        .toMatchObject({ kind: 'refused', reason: 'forbidden', callerId: 'user-1' });
    });

    it('hands authorize an Option of the user under an optional rule', async () => {
      expect(await subscribe({ feed: 'lobby' })).toMatchObject({ kind: 'admitted' });
      expect((seen.subscriber as { user: { isNone(): boolean } }).user.isNone()).toBe(true);
      expect(await subscribe({ feed: 'lobby', token: await idToken() })).toEqual({ kind: 'admitted', callerId: 'user-1' });
      expect((seen.subscriber as { user: { isNone(): boolean }; params: unknown }).user.isNone()).toBe(false);
      expect((seen.subscriber as { params: unknown }).params).toBeUndefined();
    });
  });

  describe('a subscription, by its checks', () => {
    it('refuses a token it cannot read, before anything else', async () => {
      expect(await admission().execute({ operation: 'subscribe', feed: 'nowhere', path: '/x', token: '{}' }))
        .toMatchObject({ kind: 'refused', reason: 'token-malformed' });
    });

    it('refuses a feed the site does not declare', async () => {
      expect(await subscribe({ feed: 'nowhere' })).toMatchObject({ kind: 'refused', reason: 'unknown-feed' });
    });

    it('refuses the generation before, and one that has not opened', async () => {
      expect(await subscribe({ feed: 'announcements', generation: GENERATION - 1 }))
        .toMatchObject({ kind: 'refused', reason: 'generation-closed' });
      expect(await subscribe({ feed: 'announcements', generation: GENERATION + 1 }))
        .toMatchObject({ kind: 'refused', reason: 'generation-closed' });
    });

    it('opens the next generation in the last 150 seconds, and only the next', async () => {
      const end = (GENERATION + 1) * FEED_GENERATION_SECONDS * 1000;
      vi.setSystemTime(end - 150_001);
      expect(await subscribe({ feed: 'announcements', generation: GENERATION + 1 })).toMatchObject({ kind: 'refused' });
      vi.setSystemTime(end - 150_000);
      expect(await subscribe({ feed: 'announcements', generation: GENERATION + 1 })).toMatchObject({ kind: 'admitted' });
      expect(await subscribe({ feed: 'announcements' })).toMatchObject({ kind: 'admitted' });
      expect(await subscribe({ feed: 'announcements', generation: GENERATION + 2 })).toMatchObject({ kind: 'refused' });
    });

    it('refuses parameters the schema refuses', async () => {
      expect(await subscribe({ feed: 'order-status', params: { orderId: '' }, token: await idToken() }))
        .toMatchObject({ kind: 'refused', reason: 'params-invalid' });
      expect(seen.subscriber).toBeUndefined();
    });

    it('refuses the path of other parameters, so a token opens only the stream it names', async () => {
      expect(await subscribe({ feed: 'order-status', params: { orderId: 'mine' }, pathParams: { orderId: 'theirs' }, token: await idToken() }))
        .toMatchObject({ kind: 'refused', reason: 'path-mismatch' });
      expect(seen.subscriber).toBeUndefined();
    });

    it('refuses the path of another feed, and every wildcard', async () => {
      const order = { feed: 'order-status', params: { orderId: 'o-1' }, token: await idToken() };
      const own = feedChannelPath({ feed: 'order-status', generation: GENERATION, params: { orderId: 'o-1' } });
      for (const wrong of [
        own.replace('order-status', 'staff-board'),
        '/order-status/*',
        `/order-status/${GENERATION}/*`,
        `${own}/*`,
        `${own}/`,
        own.toUpperCase(),
      ]) {
        expect(await subscribe({ ...order, path: wrong }), wrong).toMatchObject({ kind: 'refused', reason: 'path-mismatch' });
      }
      expect(await subscribe({ ...order, path: own })).toMatchObject({ kind: 'admitted' });
    });

    it('refuses what authorize refuses, and anything that is not true', async () => {
      const order = { feed: 'order-status', params: { orderId: 'o-1' }, token: await idToken() };
      for (const answer of [false, undefined, 1, 'true', {}]) {
        seen.answer = () => answer;
        expect(await subscribe(order), String(answer)).toMatchObject({ kind: 'refused', reason: 'authorize-refused', callerId: 'user-1' });
      }
    });

    it('fails closed when authorize throws', async () => {
      seen.answer = () => { throw new Error('the store is down'); };
      expect(await subscribe({ feed: 'order-status', params: { orderId: 'o-1' }, token: await idToken() }))
        .toMatchObject({ kind: 'failed', callerId: 'user-1', error: { message: 'the store is down' } });
    });

    it('fails closed when authorize takes longer than eight seconds', async () => {
      let asked: () => void = () => undefined;
      const started = new Promise<void>((resolve) => { asked = resolve; });
      seen.answer = () => { asked(); return new Promise(() => undefined); };
      const answer = subscribe({ feed: 'order-status', params: { orderId: 'o-1' }, token: await idToken() });
      await started;
      await vi.advanceTimersByTimeAsync(8_000);
      expect(await answer).toMatchObject({ kind: 'failed', callerId: 'user-1', error: { message: 'authorize did not answer within 8000 ms' } });
    });
  });

  it('refuses every other operation, a publication included', async () => {
    expect(await admission().execute({
      operation: 'other',
      feed: 'announcements',
      path: feedChannelPath({ feed: 'announcements', generation: GENERATION, params: {} }),
      token: encodeFeedToken({ idToken: await idToken({ groups: ['staff'] }), params: {} }),
    })).toMatchObject({ kind: 'refused', reason: 'operation-refused' });
  });
});
