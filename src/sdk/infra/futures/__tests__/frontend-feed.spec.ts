import { describe, expect, it, vi } from 'vitest';

import type { FeedSession } from '@/sdk/domain/interactors/feeds/feed-session';
import { FeedWorld, settle } from '@/sdk/domain/interactors/feeds/__tests__/feed-session-fakes';
import { FrontendFeed } from '../frontend-feed';

const NO_LISTENERS = { onSync: null, onState: null, onError: null };

describe('FrontendFeed', () => {
  function feedOf(world: FeedWorld): { readonly feed: FrontendFeed<{ text: string }>; readonly session: ReturnType<typeof vi.fn> } {
    const session = vi.fn((): FeedSession => world.session);
    return { feed: new FrontendFeed<{ text: string }>(session, { feed: 'announcements', params: {}, listeners: NO_LISTENERS }), session };
  }

  it('creates the session at the first subscription, and makes no request before it', async () => {
    const world = new FeedWorld();
    const { feed, session } = feedOf(world);
    const listening = feed.onSync(() => undefined).onState(() => undefined).onError(() => undefined);
    await settle();
    expect(session).not.toHaveBeenCalled();
    expect(world.manifests.reads).toBe(0);

    listening.subscribe(() => undefined);
    await settle();
    expect(session).toHaveBeenCalledTimes(1);
    expect(world.transports.connections).toHaveLength(1);
  });

  it('answers a new feed for each listener, and keeps the last of two', async () => {
    const world = new FeedWorld();
    const heard: string[] = [];
    const { feed } = feedOf(world);
    const first = feed.onSync(() => heard.push('first'));
    const second = first.onSync(() => heard.push('second'));

    second.subscribe(() => undefined);
    await settle();
    expect(heard).toEqual(['second']);
    feed.subscribe(() => undefined);
    first.subscribe(() => undefined);
    await settle();
    expect(heard).toEqual(['second', 'first']);
  });

  it('hands over the message and its identity, until the page unsubscribes', async () => {
    const world = new FeedWorld();
    const { feed } = feedOf(world);
    const listener = vi.fn();
    const subscription = feed.subscribe(listener);
    await settle();
    const { last } = world.transports.last;
    last.send('m-1', { text: 'Hello' });
    subscription.unsubscribe();
    last.send('m-2', { text: 'Bye' });

    expect(listener.mock.calls).toEqual([[{ text: 'Hello' }, { id: 'm-1', publishedAt: '2026-12-22T10:15:30.123Z' }]]);
  });
});
