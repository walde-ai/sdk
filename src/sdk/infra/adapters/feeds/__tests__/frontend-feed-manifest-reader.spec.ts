import { describe, expect, it, vi } from 'vitest';

import { WaldeNetworkError } from '@/sdk/domain/errors';
import { ManualClock } from '@/sdk/domain/interactors/feeds/__tests__/feed-session-fakes';
import { FrontendFeedManifestReader } from '../frontend-feed-manifest-reader';

const MANIFEST = {
  apiVersion: '2026-12-22',
  httpHost: 'abc.appsync-api.eu-central-1.amazonaws.com',
  realtimeUrl: 'wss://abc.appsync-realtime-api.eu-central-1.amazonaws.com/event/realtime',
  feeds: [{ name: 'announcements', mode: 'public', pools: [] }],
};
const NOW = Date.parse('2026-12-22T10:00:00Z');

function reader(answer: () => Promise<Response>): { readonly read: FrontendFeedManifestReader; readonly fetch: ReturnType<typeof vi.fn>; readonly clock: ManualClock } {
  const clock = new ManualClock(NOW);
  const fetch = vi.fn(answer);
  return { read: new FrontendFeedManifestReader({ siteOrigin: 'https://acme.example', fetch, clock }), fetch, clock };
}

describe('FrontendFeedManifestReader', () => {
  it('reads the manifest past the browser cache, each time', async () => {
    const { read, fetch } = reader(async () => new Response(JSON.stringify(MANIFEST)));
    expect((await read.read()).unwrap().manifest).toEqual(MANIFEST);
    await read.read();

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toBe('https://acme.example/_walde/manifests/feeds.json');
    expect(fetch.mock.calls[0][1]).toMatchObject({ cache: 'no-store' });
  });

  it('takes the clock of the site from Date and Age', async () => {
    const { read } = reader(async () => new Response(JSON.stringify(MANIFEST), { headers: { Date: 'Tue, 22 Dec 2026 10:03:00 GMT', Age: '40' } }));
    expect((await read.read()).unwrap().clockOffsetMs).toBe(220_000);
  });

  it('trusts the local clock when the answer does not tell the time', async () => {
    const { read } = reader(async () => new Response(JSON.stringify(MANIFEST)));
    expect((await read.read()).unwrap().clockOffsetMs).toBe(0);
  });

  it.each([
    ['a missing file, 403', async () => new Response('', { status: 403 })],
    ['a missing file, 404', async () => new Response('', { status: 404 })],
    ['another version', async () => new Response(JSON.stringify({ ...MANIFEST, apiVersion: '2027-01-01' }))],
    ['a page in its place', async () => new Response('<!doctype html><title>Acme</title>')],
    ['a malformed feed', async () => new Response(JSON.stringify({ ...MANIFEST, feeds: [{ name: 'announcements' }] }))],
  ])('answers no feeds for %s', async (_case, answer) => {
    const { read } = reader(answer);
    expect((await read.read()).unwrap().manifest).toBeNull();
  });

  it.each([
    ['a failing site', async () => new Response('', { status: 503 })],
    ['a network that is down', async () => { throw new TypeError('Failed to fetch'); }],
  ])('answers an error for %s, which a later read may not', async (_case, answer) => {
    const { read } = reader(answer as () => Promise<Response>);
    expect((await read.read()).unwrapErr()).toBeInstanceOf(WaldeNetworkError);
  });

  it('gives a site fifteen seconds to answer', async () => {
    const clock = new ManualClock(NOW);
    const read = new FrontendFeedManifestReader({
      siteOrigin: 'https://acme.example',
      clock,
      fetch: async (_input, init) => await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    }).read();
    await clock.advance(15_000);

    expect((await read).unwrapErr()).toBeInstanceOf(WaldeNetworkError);
  });
});
