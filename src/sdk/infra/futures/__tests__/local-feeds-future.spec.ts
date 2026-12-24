import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeUnexpectedError, WaldeValidationError } from '@/sdk/domain/errors';
import type { LocalFeedMessageDocument } from '@/sdk/domain/ports/out/local-feed-client';
import { LOCAL_FEEDS_ROUTE_PREFIX, LocalFeedHttpClient } from '@/sdk/infra/adapters/local-feed-http-client';
import { LocalFeedsFuture } from '../local-feeds-future';

/**
 * `localFeeds({ port })` (spec issues/2026-12-22-walde-reactivity spec-03)
 * over the client of the dev server's feed routes. The routes themselves
 * are tested in `walde-dev-server-feeds.spec.ts`.
 */
const PUBLISHED = { id: '3f0c9d1e-6a0b-4a57-9a35-0f6f7f0d2b11', publishedAt: '2026-12-22T10:15:30.123Z', subscriptions: 2 };
const MESSAGE: LocalFeedMessageDocument = { id: 'm-1', publishedAt: '2026-12-22T10:15:30.123Z', params: { orderId: 'o-42' }, message: { status: 'shipped' } };

function answering(respond: (url: string, init?: Record<string, unknown>) => Promise<Response>) {
  const fetchImpl = vi.fn(respond);
  const feeds = new LocalFeedsFuture(4100, new LocalFeedHttpClient({ baseUrl: 'http://127.0.0.1:4100', fetchImpl }));
  return { feeds, fetchImpl };
}

function streamOf(...chunks: string[]): Response {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new TextEncoder().encode(chunk));
      }
      controller.close();
    },
  }));
}

describe('LocalFeedsFuture.publish()', () => {
  it('posts the message with its parameters, and answers what the server says of it', async () => {
    const { feeds, fetchImpl } = answering(async () => new Response(JSON.stringify(PUBLISHED)));
    const published = await feeds.publish({ feed: 'order-status', params: { orderId: 'o-42' }, message: { status: 'shipped' } }).resolve();

    expect(published.unwrap()).toEqual(PUBLISHED);
    expect(LOCAL_FEEDS_ROUTE_PREFIX).toBe('/_walde/dev/feeds/');
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:4100/_walde/dev/feeds/order-status/messages', expect.objectContaining({
      method: 'POST',
      body: '{"params":{"orderId":"o-42"},"message":{"status":"shipped"}}',
    }));
  });

  it('leaves out the parameters nobody gave, which the server then names', async () => {
    const { feeds, fetchImpl } = answering(async () => new Response(JSON.stringify(PUBLISHED)));
    await feeds.publish({ feed: 'announcements', params: null, message: { text: 'Hello' } }).resolve();
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ body: '{"message":{"text":"Hello"}}' });
  });

  it('answers a refusal, a server that does not run, and an answer of something else as errors', async () => {
    const refusal = JSON.stringify({ code: 'unknown-feed', error: "This project declares no feed named 'gone'. It declares none." });
    const publish = async (respond: () => Promise<Response>) => (await answering(respond).feeds.publish({ feed: 'gone', params: null, message: {} }).resolve()).unwrapErr();

    const refused = await publish(async () => new Response(refusal, { status: 404 }));
    expect(refused).toBeInstanceOf(WaldeValidationError);
    expect(refused.message).toBe("This project declares no feed named 'gone'. It declares none.");
    const stopped = await publish(async () => { throw new TypeError('fetch failed'); });
    expect(stopped).toBeInstanceOf(WaldeConfigurationError);
    expect(stopped.message).toBe('walde dev is not running on port 4100. Start it with: walde dev');
    expect(await publish(async () => new Response('<html></html>'))).toBeInstanceOf(WaldeUnexpectedError);
  });
});

describe('LocalFeedsFuture.listen()', () => {
  it('hands over every message, whatever pieces it arrives in, and says when the server stops', async () => {
    const line = `${JSON.stringify(MESSAGE)}\n`;
    const { feeds, fetchImpl } = answering(async () => streamOf(line.slice(0, 20), `${line.slice(20)}${line}`));
    const heard: LocalFeedMessageDocument[] = [];
    const onListening = vi.fn();
    const ended = await feeds.listen({
      feed: 'order-status', params: { orderId: 'o-42' }, onListening, onMessage: (message) => heard.push(message), signal: new AbortController().signal,
    }).resolve();

    expect(fetchImpl.mock.calls[0][0]).toBe('http://127.0.0.1:4100/_walde/dev/feeds/order-status/messages?params=%7B%22orderId%22%3A%22o-42%22%7D');
    expect(onListening).toHaveBeenCalledTimes(1);
    expect(heard).toEqual([MESSAGE, MESSAGE]);
    expect(ended.unwrapErr().message).toBe('walde dev stopped.');
  });

  it('ends without an error when its caller ends it, before and after the server answered', async () => {
    const stop = new AbortController();
    const { feeds } = answering(async (_url, init) => {
      const signal = init?.signal as AbortSignal;
      return new Response(new ReadableStream({
        start(controller) {
          signal.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
        },
      }));
    });
    const request = { feed: 'announcements', params: null, onMessage: () => undefined, signal: stop.signal };
    const ended = await feeds.listen({ ...request, onListening: () => stop.abort() }).resolve();
    expect(ended.isOk()).toBe(true);

    const { feeds: unreached } = answering(async () => { throw new DOMException('aborted', 'AbortError'); });
    expect((await unreached.listen({ ...request, onListening: () => undefined }).resolve()).isOk()).toBe(true);
  });
});
