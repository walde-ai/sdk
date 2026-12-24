import { describe, expect, it } from 'vitest';

import { feedRetryDelayMs } from '../feed-retry-delay';
import { FeedWorld, GENERATION, settle } from './feed-session-fakes';

const SECOND = 1_000;

describe('feedRetryDelayMs', () => {
  it('doubles from one second to thirty, and draws each between half and the whole', () => {
    const delays = (draw: number): number[] => [1, 2, 3, 4, 5, 6, 40].map((failures) => feedRetryDelayMs(failures, () => draw));
    expect(delays(0)).toEqual([500, 1_000, 2_000, 4_000, 8_000, 15_000, 15_000]);
    expect(delays(1)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });
});

describe('the reconnection of a session', () => {
  it('connects again after a lost connection, and reports a gap', async () => {
    const world = new FeedWorld();
    const heard = world.listen('announcements');
    await settle();
    await world.transports.last.lose();
    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first', 'reconnecting']);
    expect(world.clock.nextDelayMs()).toBe(500);

    const reads = world.manifests.reads;
    await world.clock.advance(500);

    expect(world.manifests.reads).toBe(reads + 1);
    expect(world.transports.connections).toHaveLength(2);
    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first', 'reconnecting', 'connected', 'sync:gap']);
  });

  it('waits longer after each failure in a row, and starts over once connected', async () => {
    const world = new FeedWorld();
    world.draws = [1];
    world.transports.connects = false;
    world.listen('announcements');
    const waits: Array<number | null> = [];
    for (let attempt = 0; attempt < 7; attempt += 1) {
      await settle();
      waits.push(world.clock.nextDelayMs());
      await world.clock.advance(world.clock.nextDelayMs() ?? 0);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 30, 30].map((seconds) => seconds * SECOND));

    world.transports.connects = true;
    await world.clock.advance(30 * SECOND);
    await world.transports.last.lose();
    expect(world.clock.nextDelayMs()).toBe(1 * SECOND);
  });

  it('tells a stream that never connected to load its data for the first time', async () => {
    const world = new FeedWorld();
    world.transports.connects = false;
    const heard = world.listen('announcements');
    await settle();
    world.transports.connects = true;
    await world.clock.advance(1 * SECOND);

    expect(heard.events).toEqual(['connecting', 'reconnecting', 'connected', 'sync:first']);
  });

  it('retries a site that does not answer', async () => {
    const world = new FeedWorld();
    world.manifests.unanswered = true;
    const heard = world.listen('announcements');
    await settle();
    expect(heard.events).toEqual(['connecting', 'reconnecting']);

    world.manifests.unanswered = false;
    await world.clock.advance(1 * SECOND);
    expect(heard.states).toEqual(['connecting', 'reconnecting', 'connected']);
  });

  it('retries a session that could not be read', async () => {
    const world = new FeedWorld();
    world.tokens.users.set('customers', 'user-1');
    world.tokens.unread = true;
    const heard = world.listen('order-status', { orderId: 'o-1' });
    await settle();
    expect(heard.states).toEqual(['connecting', 'reconnecting']);

    world.tokens.unread = false;
    await world.clock.advance(1 * SECOND);
    expect(heard.states).toEqual(['connecting', 'reconnecting', 'connected']);
  });

  it('tries at once when the browser comes back online', async () => {
    const world = new FeedWorld();
    world.draws = [1];
    world.transports.connects = false;
    const heard = world.listen('announcements');
    await world.clock.advance(20 * SECOND);
    const attempts = world.transports.connections.length;

    world.transports.connects = true;
    await world.comeOnline();

    expect(world.transports.connections).toHaveLength(attempts + 1);
    expect(heard.states[heard.states.length - 1]).toBe('connected');
    await world.clock.advance(60 * SECOND);
    expect(world.transports.connections).toHaveLength(attempts + 1);
  });

  it('ignores the online event of a page that is connected', async () => {
    const world = new FeedWorld();
    world.listen('announcements');
    await settle();
    await world.comeOnline();

    expect(world.transports.connections).toHaveLength(1);
  });

  it('listens to the generation in force after a long sleep', async () => {
    const world = new FeedWorld();
    const heard = world.listen('announcements');
    await settle();
    world.clock.currentMs += 5 * 3_600 * SECOND;
    await world.transports.last.lose();
    await world.clock.advance(1 * SECOND);

    expect(world.transports.last.last.generation).toBe(GENERATION + 20);
    expect(heard.events[heard.events.length - 1]).toBe('sync:gap');
  });

  it('retries one stream alone when its subscription fails', async () => {
    const world = new FeedWorld();
    const steady = world.listen('announcements');
    await settle();
    world.transports.accepts = 'failed';
    const failing = world.listen('live-prices');
    await settle();
    expect(failing.events).toEqual(['connecting', 'reconnecting']);

    world.transports.accepts = 'accepted';
    await world.clock.advance(1 * SECOND);

    expect(failing.events).toEqual(['connecting', 'reconnecting', 'connected', 'sync:first']);
    expect(steady.events).toEqual(['connecting', 'connected', 'sync:first']);
    expect(world.transports.connections).toHaveLength(1);
  });

  it('stops trying when the page unsubscribes', async () => {
    const world = new FeedWorld();
    world.transports.connects = false;
    const heard = world.listen('announcements');
    await settle();
    heard.subscription.unsubscribe();
    await world.clock.advance(120 * SECOND);

    expect(world.transports.connections).toHaveLength(1);
    expect(world.clock.nextDelayMs()).toBeNull();
  });

  it('ignores a connection that is accepted after the page left', async () => {
    const world = new FeedWorld();
    world.transports.connects = null;
    const heard = world.listen('announcements');
    await settle();
    heard.subscription.unsubscribe();
    expect(world.transports.last.closed).toBe(true);
    await world.transports.last.answer(true);

    expect(heard.events).toEqual(['connecting']);
    expect(world.transports.last.subscriptions).toHaveLength(0);
  });
});
