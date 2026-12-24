import { describe, expect, it } from 'vitest';

import { FeedRenewalSchedule } from '../feed-renewal-schedule';
import { FeedWorld, GENERATION, GENERATION_START_MS, settle } from './feed-session-fakes';

const SECOND = 1_000;
/** A draw of 0 renews 30 seconds before the end, and one of almost 1 two minutes before it. */
const LATEST = 0;
const EARLIEST = 0.999999;

describe('FeedRenewalSchedule', () => {
  it('draws the renewal between 120 and 30 seconds before the end', () => {
    expect(new FeedRenewalSchedule(() => LATEST).renewalDelayMs(GENERATION, GENERATION_START_MS)).toBe(870 * SECOND);
    expect(Math.round(new FeedRenewalSchedule(() => EARLIEST).renewalDelayMs(GENERATION, GENERATION_START_MS) / SECOND)).toBe(780);
  });

  it('renews at once when the moment has passed', () => {
    expect(new FeedRenewalSchedule(() => EARLIEST).renewalDelayMs(GENERATION, GENERATION_START_MS + 850 * SECOND)).toBe(0);
  });

  it('keeps the old subscription thirty seconds past the end', () => {
    const schedule = new FeedRenewalSchedule(() => LATEST);
    expect(schedule.endDelayMs(GENERATION, GENERATION_START_MS + 880 * SECOND)).toBe(20 * SECOND);
    expect(schedule.removalDelayMs(GENERATION, GENERATION_START_MS + 880 * SECOND)).toBe(50 * SECOND);
  });

  it('knows when the gate opens the next generation', () => {
    const schedule = new FeedRenewalSchedule(() => LATEST);
    expect(schedule.isOpen(GENERATION + 1, GENERATION_START_MS + 749 * SECOND)).toBe(false);
    expect(schedule.isOpen(GENERATION + 1, GENERATION_START_MS + 750 * SECOND)).toBe(true);
  });
});

describe('the renewal of a stream', () => {
  async function connected(draw = LATEST, startAtSecond = 0): Promise<{ world: FeedWorld; heard: ReturnType<FeedWorld['listen']> }> {
    const world = new FeedWorld();
    world.clock.currentMs += startAtSecond * SECOND;
    world.draws = [draw];
    world.tokens.users.set('customers', 'user-1');
    const heard = world.listen('order-status', { orderId: 'o-1' });
    await settle();
    return { world, heard };
  }

  it('subscribes to the next generation before the current one ends, with a token of the last five minutes', async () => {
    const { world, heard } = await connected();

    await world.clock.advance(869 * SECOND);
    expect(world.transports.last.subscriptions).toHaveLength(1);
    await world.clock.advance(1 * SECOND);

    expect(world.transports.last.last.generation).toBe(GENERATION + 1);
    expect(world.tokens.requests[world.tokens.requests.length - 1].maxAgeMs).toBe(300 * SECOND);
    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first']);
  });

  it('hears the messages on both sides of the boundary, and calls no listener for the change', async () => {
    const { world, heard } = await connected();
    await world.clock.advance(890 * SECOND);
    const [old, next] = world.transports.last.subscriptions;

    old.send('before');
    await world.clock.advance(12 * SECOND);
    next.send('after');
    old.send('late');
    old.send('after');
    await world.clock.advance(27 * SECOND);
    expect(old.cancelled).toBe(false);
    await world.clock.advance(1 * SECOND);

    expect(old.cancelled).toBe(true);
    expect(next.cancelled).toBe(false);
    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first', 'message:before', 'message:after', 'message:late']);
  });

  it('renews at once when it connected after its moment', async () => {
    const { world, heard } = await connected(EARLIEST, 860);
    await world.clock.advance(0);

    expect(world.transports.last.subscriptions.map(({ generation }) => generation)).toEqual([GENERATION, GENERATION + 1]);
    expect(heard.states).toEqual(['connecting', 'connected']);
  });

  it('goes on for hours without a gap', async () => {
    const { world, heard } = await connected(0.5);
    await world.clock.advance(4 * 3_600 * SECOND);

    expect(world.transports.last.last.generation).toBeGreaterThanOrEqual(GENERATION + 16);
    expect(world.transports.last.held.length).toBeLessThanOrEqual(2);
    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first']);
  });

  it('counts generations by the clock of the site', async () => {
    const world = new FeedWorld();
    world.draws = [LATEST];
    world.clock.currentMs -= 7 * 60 * SECOND;
    world.manifests.clockOffsetMs = 7 * 60 * SECOND;
    world.listen('announcements');
    await settle();
    expect(world.transports.last.last.generation).toBe(GENERATION);

    await world.clock.advance(870 * SECOND);
    expect(world.transports.last.last.generation).toBe(GENERATION + 1);
  });

  it('waits for the real moment when a refusal showed that it asked too early', async () => {
    const world = new FeedWorld();
    world.draws = [LATEST];
    world.transports.accepts = 'accepted';
    world.manifests.clockOffsetMs = 600 * SECOND;
    const heard = world.listen('announcements');
    await settle();
    world.transports.accepts = 'refused';
    world.manifests.clockOffsetMs = 0;
    await world.clock.advance(270 * SECOND);
    expect(world.transports.last.subscriptions).toHaveLength(2);
    expect(heard.errors).toEqual([]);

    world.transports.accepts = 'accepted';
    await world.clock.advance(600 * SECOND);

    expect(world.transports.last.subscriptions).toHaveLength(3);
    expect(world.transports.last.last.generation).toBe(GENERATION + 1);
    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first']);
  });

  it('ends at once when the renewal is refused twice', async () => {
    const { world, heard } = await connected();
    world.transports.accepts = 'refused';
    await world.clock.advance(870 * SECOND);

    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first', 'disconnected', 'error:refused']);
    expect(world.transports.last.held).toHaveLength(0);
  });

  it('is retried when it fails, and nobody notices when it succeeds in time', async () => {
    const { world, heard } = await connected();
    world.transports.accepts = 'failed';
    await world.clock.advance(873 * SECOND);
    world.transports.accepts = 'accepted';
    await world.clock.advance(60 * SECOND);

    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first']);
    expect(world.transports.last.held).toHaveLength(1);
  });

  it('reports a gap when the generation ended first', async () => {
    const { world, heard } = await connected();
    world.transports.accepts = 'failed';
    await world.clock.advance(901 * SECOND);
    expect(heard.states).toEqual(['connecting', 'connected', 'reconnecting']);

    world.transports.accepts = 'accepted';
    await world.clock.advance(60 * SECOND);

    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first', 'reconnecting', 'connected', 'sync:gap']);
    expect(world.transports.last.held.map(({ generation }) => generation)).toEqual([GENERATION + 1]);
  });

  it('ends when the session is over by the time of the renewal', async () => {
    const { world, heard } = await connected();
    world.tokens.users.clear();
    await world.clock.advance(870 * SECOND);

    expect(heard.events).toEqual(['connecting', 'connected', 'sync:first', 'disconnected', 'error:unauthenticated']);
  });
});
