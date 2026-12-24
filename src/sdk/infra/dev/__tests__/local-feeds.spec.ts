import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import { WaldeFeed } from '@/sdk/domain/entities/feed';
import { FeedDefinitionReader } from '@/sdk/domain/entities/feed-definition-reader';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import type { AdmitFeedSubscriber } from '@/sdk/domain/interactors/feeds/admit-feed-subscriber';
import { ManualClock } from '@/sdk/domain/interactors/feeds/__tests__/feed-session-fakes';
import { LOCAL_FEEDS_ROUTE_PREFIX } from '@/sdk/infra/adapters/local-feed-http-client';
import { LocalFeedBroker } from '../local-feed-broker';
import { LocalFeeds } from '../local-feeds';

class Announcements extends WaldeFeed {
  readonly params = WaldeInput.none();
  readonly message = z.object({ text: z.string() });
  readonly auth = WaldeAuth.public();
}

/** What a terminal that listens for hours needs; the routes themselves are tested in `walde-dev-server-feeds.spec.ts`. */
describe('LocalFeeds: a terminal that listens', () => {
  const clock = new ManualClock();
  let feeds: LocalFeeds;
  let server: http.Server;

  beforeEach(async () => {
    const broker = new LocalFeedBroker({ nowMs: () => clock.nowMs(), log: () => undefined });
    const definition = new FeedDefinitionReader().fromClass(Announcements);
    feeds = new LocalFeeds({
      feeds: [{ definition, rule: { mode: 'public', pools: {} } as never }],
      port: 3001,
      broker,
      admission: {} as AdmitFeedSubscriber,
      clock,
      log: () => undefined,
    });
    server = http.createServer((request, response) => void feeds.handleRequest(request, async () => undefined, response));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });

  afterEach(async () => {
    feeds.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('receives an empty line a minute while nothing is published, and none once it left', async () => {
    const leave = new AbortController();
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}${LOCAL_FEEDS_ROUTE_PREFIX}announcements/messages`, { signal: leave.signal });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();

    await clock.advance(60_000);
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('\n');
    await clock.advance(60_000);
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('\n');

    leave.abort();
    for (let turn = 0; turn < 400 && clock.nextDelayMs() !== null; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(clock.nextDelayMs()).toBeNull();
  });
});
