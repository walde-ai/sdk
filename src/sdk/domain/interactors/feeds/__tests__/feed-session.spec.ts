import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeFeedError } from '@/sdk/domain/errors/walde-feed-error';
import { FEED_MAX_STREAMS } from '../feed-session';
import { FeedWorld, GENERATION, OPTIONAL_FEED, PRIVATE_FEED, PUBLIC_FEED, manifestOf, settle } from './feed-session-fakes';

describe('FeedSession', () => {
  it('connects at the first subscription and tells the listener when to load its data', async () => {
    const world = new FeedWorld();
    const heard = world.listen('announcements');

    expect(heard.events).toEqual([]);
    await settle();

    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first']);
    expect(world.transports.connections).toHaveLength(1);
    expect(world.transports.last.request.endpoint).toMatchObject({
      httpHost: 'abc.appsync-api.eu-central-1.amazonaws.com',
      realtimeUrl: 'wss://abc.appsync-realtime-api.eu-central-1.amazonaws.com/event/realtime',
    });
    expect(world.transports.last.last.request.path).toMatch(new RegExp(`^/announcements/${GENERATION}/[0-9a-f]{48}$`));
  });

  it('delivers a message with its identity', async () => {
    const world = new FeedWorld();
    const heard = world.listen('announcements');
    await settle();

    world.transports.last.last.send('m-1', { text: 'Hello' });

    expect(heard.messages).toEqual([{ message: { text: 'Hello' }, info: { id: 'm-1', publishedAt: '2026-12-22T10:15:30.123Z' } }]);
  });

  it('delivers a message once per id, and drops an envelope of another version', async () => {
    const world = new FeedWorld();
    const heard = world.listen('announcements');
    await settle();
    const { last } = world.transports.last;

    last.send('m-1');
    last.send('m-1');
    last.request.onEvent('{"v":2,"id":"m-2","publishedAt":"2026-12-22T10:15:30.123Z","message":{}}');
    last.request.onEvent('no json');
    last.send('m-3');

    expect(heard.messages.map(({ info }) => info.id)).toEqual(['m-1', 'm-3']);
  });

  it('remembers the last 256 ids of a stream', async () => {
    const world = new FeedWorld();
    const heard = world.listen('announcements');
    await settle();
    const { last } = world.transports.last;

    for (let index = 0; index <= 256; index += 1) {
      last.send(`m-${index}`);
    }
    last.send('m-1');
    last.send('m-0');

    expect(heard.messages).toHaveLength(258);
    expect(heard.messages[257].info.id).toBe('m-0');
  });

  it('shares one subscription between the listeners of a stream, whatever order the parameters have', async () => {
    const world = new FeedWorld();
    world.tokens.users.set('customers', 'user-1');
    const first = world.listen('order-status', { orderId: 'o-1', region: 'eu' });
    await settle();

    const second = world.listen('order-status', { region: 'eu', orderId: 'o-1' });
    expect(second.events).toEqual([]);
    await settle();
    world.transports.last.last.send('m-1');

    expect(world.transports.last.subscriptions).toHaveLength(1);
    expect(second.events).toEqual(['connected', 'sync:first', 'message:m-1']);
    expect(first.events).toEqual(['connecting', 'connected', 'sync:first', 'message:m-1']);
  });

  it('keeps a shared subscription until its last listener leaves', async () => {
    const world = new FeedWorld();
    const first = world.listen('announcements');
    const second = world.listen('announcements');
    await settle();
    const { last } = world.transports.last;

    first.subscription.unsubscribe();
    first.subscription.unsubscribe();
    last.send('m-1');

    expect(last.cancelled).toBe(false);
    expect(first.messages).toHaveLength(0);
    expect(second.messages).toHaveLength(1);
    second.subscription.unsubscribe();
    expect(last.cancelled).toBe(true);
  });

  it('uses one connection for every stream', async () => {
    const world = new FeedWorld();
    world.tokens.users.set('customers', 'user-1');
    world.listen('announcements');
    world.listen('order-status', { orderId: 'o-1' });
    await settle();
    world.listen('order-status', { orderId: 'o-2' });
    await settle();

    expect(world.transports.connections).toHaveLength(1);
    expect(world.transports.last.held).toHaveLength(3);
  });

  it('calls no listener after unsubscribe, even one that was about to be called', async () => {
    const world = new FeedWorld();
    const heard = world.listen('announcements');
    heard.subscription.unsubscribe();
    await settle();

    expect(heard.events).toEqual([]);
  });

  it('refuses the stream beyond a hundred, and takes another once one ended', async () => {
    const world = new FeedWorld();
    world.tokens.users.set('customers', 'user-1');
    const heard = Array.from({ length: FEED_MAX_STREAMS }, (_unused, index) => world.listen('order-status', { orderId: `o-${index}` }));
    await settle();

    const refused = world.listen('order-status', { orderId: 'one-more' });
    expect(refused.events).toEqual([]);
    await settle();
    expect(refused.events).toEqual(['disconnected', 'error:too-many-subscriptions']);
    expect(refused.errors[0]).toBeInstanceOf(WaldeFeedError);
    expect(refused.errors[0].details).toMatchObject({ feed: 'order-status' });

    heard[0].subscription.unsubscribe();
    const accepted = world.listen('order-status', { orderId: 'one-more' });
    await settle();
    expect(accepted.events).toEqual(['connecting', 'connected', 'sync:first']);
  });

  it('closes the connection ten seconds after the last subscription ended', async () => {
    const world = new FeedWorld();
    const heard = world.listen('announcements');
    await settle();
    heard.subscription.unsubscribe();

    await world.clock.advance(9_999);
    expect(world.transports.last.closed).toBe(false);
    await world.clock.advance(1);
    expect(world.transports.last.closed).toBe(true);
    expect(world.clock.nextDelayMs()).toBeNull();
    expect(world.onlineListeners.size).toBe(0);
  });

  it('keeps the connection for a subscription that follows within those ten seconds', async () => {
    const world = new FeedWorld();
    const first = world.listen('announcements');
    await settle();
    first.subscription.unsubscribe();
    await world.clock.advance(5_000);
    const second = world.listen('announcements');
    await world.clock.advance(20_000);

    expect(world.transports.connections).toHaveLength(1);
    expect(world.transports.last.closed).toBe(false);
    expect(second.events).toEqual(['connecting', 'connected', 'sync:first']);
  });

  it('connects again after it closed', async () => {
    const world = new FeedWorld();
    world.listen('announcements').subscription.unsubscribe();
    const first = world.listen('announcements');
    await settle();
    first.subscription.unsubscribe();
    await world.clock.advance(10_000);
    const second = world.listen('announcements');
    await settle();

    expect(world.transports.last.closed).toBe(false);
    expect(second.events).toEqual(['connecting', 'connected', 'sync:first']);
  });

  it('reports the error of a listener and goes on with the others', async () => {
    const world = new FeedWorld();
    const failure = new Error('the page has a bug');
    world.session.subscribe({
      feed: 'announcements',
      params: {},
      onMessage: () => {
        throw failure;
      },
      listeners: { onSync: null, onState: null, onError: null },
    });
    const heard = world.listen('announcements');
    await settle();
    world.transports.last.last.send('m-1');
    world.transports.last.last.send('m-2');

    expect(world.reported).toEqual([failure, failure]);
    expect(heard.messages).toHaveLength(2);
  });

  it('refuses a runtime without a WebSocket at the call', () => {
    const world = new FeedWorld();
    world.transports.supported = false;

    expect(() => world.listen('announcements')).toThrow(WaldeConfigurationError);
  });

  describe('a feed the site does not publish', () => {
    it.each([
      ['the site has no feeds', null],
      ['the manifest does not name it', manifestOf(PUBLIC_FEED)],
    ])('ends the subscription when %s', async (_case, manifest) => {
      const world = new FeedWorld();
      world.manifests.manifest = manifest;
      const heard = world.listen('order-status', { orderId: 'o-1' });
      await settle();

      expect(heard.events).toEqual(['connecting', 'disconnected', 'error:unknown-feed']);
      expect(world.transports.connections).toHaveLength(0);
      expect(world.clock.nextDelayMs()).toBeNull();
    });

    it('reads the manifest again on an open connection, for a feed that was deployed since', async () => {
      const world = new FeedWorld();
      world.manifests.manifest = manifestOf(PUBLIC_FEED);
      world.listen('announcements');
      await settle();
      world.manifests.manifest = manifestOf(PUBLIC_FEED, OPTIONAL_FEED);

      const deployed = world.listen('live-prices');
      await settle();
      const unknown = world.listen('gone');
      await settle();

      expect(deployed.events).toEqual(['connecting', 'connected', 'sync:first']);
      expect(unknown.events).toEqual(['connecting', 'disconnected', 'error:unknown-feed']);
      expect(world.transports.connections).toHaveLength(1);
    });
  });

  describe('the caller', () => {
    it('presents the session of the first pool that has one, on the connection and the subscription', async () => {
      const world = new FeedWorld();
      world.tokens.users.set('staff', 'user-9');
      const heard = world.listen('order-status', { orderId: 'o-1' });
      await settle();

      expect(heard.states).toEqual(['connecting', 'connected']);
      expect(world.tokens.requests[0].pools).toEqual(['customers', 'staff']);
      expect(world.transports.last.last.idToken).toBe('user-9-token-2');
    });

    it('presents no user to a public feed, without reading a session', async () => {
      const world = new FeedWorld();
      world.tokens.users.set('customers', 'user-1');
      world.listen('announcements');
      await settle();

      expect(world.tokens.requests).toEqual([]);
      expect(world.transports.last.last.idToken).toBe('');
    });

    it('ends a feed that requires a user when there is none, and leaves the others alone', async () => {
      const world = new FeedWorld();
      const heard = world.listen('order-status', { orderId: 'o-1' });
      const open = world.listen('live-prices');
      await settle();

      expect(heard.events).toEqual(['connecting', 'disconnected', 'error:unauthenticated']);
      expect(open.events).toEqual(['connecting', 'connected', 'sync:first']);
    });

    it('listens again as the new user, with a gap', async () => {
      const world = new FeedWorld();
      world.tokens.users.set('customers', 'user-1');
      const heard = world.listen('order-status', { orderId: 'o-1' });
      const open = world.listen('announcements');
      await settle();
      const [before] = world.transports.last.held.filter(({ request }) => request.path.startsWith('/order-status/'));

      await world.tokens.signIn('customers', 'user-2');

      expect(before.cancelled).toBe(true);
      expect(world.transports.last.last.idToken).toContain('user-2');
      expect(heard.events).toEqual(['connecting', 'connected', 'sync:first', 'reconnecting', 'connected', 'sync:gap']);
      expect(open.events).toEqual(['connecting', 'connected', 'sync:first']);
    });

    it('does nothing when the tokens change and the user does not', async () => {
      const world = new FeedWorld();
      world.tokens.users.set('customers', 'user-1');
      const heard = world.listen('order-status', { orderId: 'o-1' });
      await settle();

      await world.tokens.signIn('customers', 'user-1');

      expect(world.transports.last.subscriptions).toHaveLength(1);
      expect(heard.events).toEqual(['connecting', 'connected', 'sync:first']);
    });

    it('ends a feed that requires a user when that user signs out', async () => {
      const world = new FeedWorld();
      world.tokens.users.set('customers', 'user-1');
      const heard = world.listen('order-status', { orderId: 'o-1' });
      await settle();

      await world.tokens.signIn('customers', null);

      expect(heard.events).toEqual(['connecting', 'connected', 'sync:first', 'disconnected', 'error:unauthenticated']);
      expect(world.transports.last.held).toHaveLength(0);
    });

    it('listens to an optional feed without a user after the sign-out', async () => {
      const world = new FeedWorld();
      world.tokens.users.set('customers', 'user-1');
      const heard = world.listen('live-prices');
      await settle();

      await world.tokens.signIn('customers', null);

      expect(world.transports.last.last.idToken).toBe('');
      expect(heard.events).toEqual(['connecting', 'connected', 'sync:first', 'reconnecting', 'connected', 'sync:gap']);
    });

    it('follows the sessions of the pools its streams accept, for as long as they last', async () => {
      const world = new FeedWorld();
      world.manifests.manifest = manifestOf(PUBLIC_FEED, PRIVATE_FEED);
      world.tokens.users.set('customers', 'user-1');
      world.listen('announcements');
      await settle();
      expect([...world.tokens.watched.keys()]).toEqual([]);

      const heard = world.listen('order-status', { orderId: 'o-1' });
      await settle();
      expect([...world.tokens.watched.keys()].sort()).toEqual(['customers', 'staff']);

      heard.subscription.unsubscribe();
      expect([...world.tokens.watched.keys()]).toEqual([]);
    });
  });

  describe('a refused subscription', () => {
    it('reads the manifest and a new token before it asks a second time', async () => {
      const world = new FeedWorld();
      world.tokens.users.set('customers', 'user-1');
      world.transports.accepts = null;
      const heard = world.listen('order-status', { orderId: 'o-1' });
      await settle();
      const reads = world.manifests.reads;

      await world.transports.last.last.reply('refused');
      expect(world.manifests.reads).toBe(reads + 1);
      expect(world.tokens.requests[world.tokens.requests.length - 1].maxAgeMs).toBe(0);
      await world.transports.last.last.reply('accepted');

      expect(world.transports.last.subscriptions).toHaveLength(2);
      expect(heard.events).toEqual(['connecting', 'connected', 'sync:first']);
    });

    it('is final the second time', async () => {
      const world = new FeedWorld();
      world.tokens.users.set('customers', 'user-1');
      world.transports.accepts = 'refused';
      const heard = world.listen('order-status', { orderId: 'o-1' });
      await settle();

      expect(world.transports.last.subscriptions).toHaveLength(2);
      expect(heard.events).toEqual(['connecting', 'disconnected', 'error:refused']);
      expect(heard.errors[0].message).toBe('The feed "order-status" refused this user or these parameters.');
    });

    it('does not count a refusal from before a subscription that was accepted', async () => {
      const world = new FeedWorld();
      world.tokens.users.set('customers', 'user-1');
      world.transports.accepts = null;
      const heard = world.listen('order-status', { orderId: 'o-1' });
      await settle();
      await world.transports.last.last.reply('refused');
      await world.transports.last.last.reply('accepted');

      await world.tokens.signIn('customers', 'user-2');
      await world.transports.last.last.reply('refused');
      await world.transports.last.last.reply('accepted');

      expect(heard.errors).toEqual([]);
      expect(heard.states[heard.states.length - 1]).toBe('connected');
    });

    it('corrects a wrong local clock before the second attempt', async () => {
      const world = new FeedWorld();
      world.manifests.clockOffsetMs = -20 * 60_000;
      world.transports.accepts = null;
      const heard = world.listen('announcements');
      await settle();
      expect(world.transports.last.last.generation).toBe(GENERATION - 2);

      world.manifests.clockOffsetMs = 0;
      await world.transports.last.last.reply('refused');
      expect(world.transports.last.last.generation).toBe(GENERATION);
      await world.transports.last.last.reply('accepted');
      expect(heard.events).toEqual(['connecting', 'connected', 'sync:first']);
    });
  });
});
