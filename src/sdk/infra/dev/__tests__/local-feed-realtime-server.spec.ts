import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

import { feedChannelPath, feedGenerationAt } from '@/sdk/domain/entities/feed-address';
import type { FeedEnvelope } from '@/sdk/domain/entities/feed-envelope';
import { encodeBase64UrlJson, encodeFeedToken } from '@/sdk/domain/entities/feed-token';
import type { AdmitFeedSubscriber, FeedAdmission, FeedAdmissionRequest } from '@/sdk/domain/interactors/feeds/admit-feed-subscriber';
import { ManualClock } from '@/sdk/domain/interactors/feeds/__tests__/feed-session-fakes';
import type { FeedSubscribeAnswer } from '@/sdk/domain/ports/out/feed-transport';
import { SystemClock } from '@/sdk/infra/adapters/auth/system-clock';
import { AppSyncFeedTransportFactory } from '@/sdk/infra/adapters/feeds/appsync-feed-transport';
import { NodeWebSocketClientFactory } from '@/sdk/infra/adapters/node-web-socket-client-factory';
import { LocalFeedBroker } from '../local-feed-broker';
import { LOCAL_FEEDS_REALTIME_PATH, LocalFeedRealtimeServer } from '../local-feed-realtime-server';

/**
 * The realtime server of `walde dev` over a real socket on a free port, with
 * the transport a page uses. The gate is a stand-in here; its own rules are
 * tested beside it, and the two together in the dev server's test.
 */
describe('LocalFeedRealtimeServer', () => {
  const lines: string[] = [];
  const asked: FeedAdmissionRequest[] = [];
  const clock = new ManualClock();
  let decide: (request: FeedAdmissionRequest) => FeedAdmission;
  let broker: LocalFeedBroker;
  let realtime: LocalFeedRealtimeServer;
  let server: http.Server;
  let host: string;

  const PARAMS = { orderId: 'o-1' };
  const TOKEN = encodeFeedToken({ idToken: 'id-token', params: PARAMS });
  const pathNow = (): string => feedChannelPath({ feed: 'order-status', params: PARAMS, generation: feedGenerationAt(Date.now()) });

  beforeEach(async () => {
    lines.length = 0;
    asked.length = 0;
    decide = () => ({ kind: 'admitted', callerId: 'user-1' });
    const log = (line: string): void => void lines.push(line);
    broker = new LocalFeedBroker({ nowMs: () => Date.now(), log });
    const admission = {
      execute: async (request: FeedAdmissionRequest) => {
        asked.push(request);
        return decide(request);
      },
    } as unknown as AdmitFeedSubscriber;
    realtime = new LocalFeedRealtimeServer({ broker, admission, clock, log });
    server = http.createServer();
    server.on('upgrade', (request, socket, head) => realtime.handleUpgrade(request, socket, head));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    realtime.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function connect(onLost: () => void = () => undefined) {
    return new AppSyncFeedTransportFactory({ webSockets: new NodeWebSocketClientFactory(), isSupported: () => true, clock: new SystemClock() })
      .connect({ endpoint: { httpHost: host, realtimeUrl: `ws://${host}${LOCAL_FEEDS_REALTIME_PATH}` }, token: TOKEN, onLost });
  }

  /** Waits for something the other side of the socket causes. */
  async function until(ready: () => boolean): Promise<void> {
    for (let turn = 0; turn < 400 && !ready(); turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(ready()).toBe(true);
  }

  async function listen(events: string[]): Promise<{ readonly answer: FeedSubscribeAnswer; readonly cancel: () => void }> {
    const transport = connect();
    expect(await transport.opened).toBe(true);
    const subscription = transport.subscribe({ path: pathNow(), token: TOKEN, onEvent: (text) => events.push(text) });
    return { answer: await subscription.answer, cancel: () => subscription.cancel() };
  }

  const envelope = (id: string): FeedEnvelope => ({ v: 1, id, publishedAt: '2026-12-22T10:15:30.123Z', message: { status: 'shipped' } });

  it('asks the gate for the connection and the subscription as AppSync does', async () => {
    expect((await listen([])).answer).toBe('accepted');

    expect(asked).toEqual([
      { operation: 'connect', feed: '', path: '', token: TOKEN },
      { operation: 'subscribe', feed: 'order-status', path: pathNow(), token: TOKEN },
    ]);
    expect(lines).toEqual(['[feed] order-status subscribed by user-1']);
  });

  it('names a listener without a user anonymous', async () => {
    decide = () => ({ kind: 'admitted', callerId: '' });
    await listen([]);
    expect(lines).toEqual(['[feed] order-status subscribed by anonymous']);
  });

  it('delivers one message to two pages, and nothing to one that left', async () => {
    const first: string[] = [];
    const second: string[] = [];
    await listen(first);
    const leaving = await listen(second);
    broker.deliver({ feed: 'order-status', params: PARAMS, envelope: envelope('m-1') });
    await until(() => first.length === 1 && second.length === 1);
    leaving.cancel();
    await until(() => broker.deliver({ feed: 'order-status', params: PARAMS, envelope: envelope('probe') }) === 1);
    broker.deliver({ feed: 'order-status', params: PARAMS, envelope: envelope('m-2') });
    await until(() => first.some((text) => (JSON.parse(text) as FeedEnvelope).id === 'm-2'));

    expect(JSON.parse(first[0])).toEqual(envelope('m-1'));
    expect(second.map((text) => (JSON.parse(text) as FeedEnvelope).id)).not.toContain('m-2');
    expect(lines).toContain('[feed] order-status published m-1 to 2 subscriptions');
    expect(lines[lines.length - 1]).toBe('[feed] order-status published m-2 to 1 subscription');
  });

  it('delivers nothing of another stream', async () => {
    await listen([]);
    expect(broker.deliver({ feed: 'order-status', params: { orderId: 'o-2' }, envelope: envelope('m-1') })).toBe(0);
  });

  it('refuses a connection without telling the page why, and tells the developer', async () => {
    decide = () => ({ kind: 'refused', callerId: '', reason: 'unauthenticated', detail: 'every feed of the site requires a signed-in user' });
    expect(await connect().opened).toBe(false);
    expect(lines).toEqual(['[feed] connection refused: every feed of the site requires a signed-in user']);
  });

  it('refuses a subscription and keeps the connection', async () => {
    const transport = connect();
    await transport.opened;
    decide = () => ({ kind: 'refused', callerId: 'user-1', reason: 'authorize-refused', detail: 'authorize returned false' });
    const refused = transport.subscribe({ path: pathNow(), token: TOKEN, onEvent: () => undefined });
    expect(await refused.answer).toBe('refused');
    decide = () => ({ kind: 'admitted', callerId: 'user-1' });
    const accepted = transport.subscribe({ path: pathNow(), token: TOKEN, onEvent: () => undefined });

    expect(await accepted.answer).toBe('accepted');
    expect(lines[0]).toBe('[feed] order-status refused: authorize returned false');
  });

  it('answers a gate that failed as AppSync does, which a page retries', async () => {
    const transport = connect();
    await transport.opened;
    decide = () => ({ kind: 'failed', callerId: 'user-1', error: new Error('the orders store is empty') });

    expect(await transport.subscribe({ path: pathNow(), token: TOKEN, onEvent: () => undefined }).answer).toBe('failed');
    expect(lines).toEqual(['[feed] order-status refused: the orders store is empty']);
  });

  it('keeps a connection alive once a minute, refuses a publication, and ignores what it cannot read', async () => {
    const frames: Array<Record<string, unknown>> = [];
    const header = `header-${encodeBase64UrlJson({ host, Authorization: TOKEN })}`;
    const client = new WebSocket(`ws://${host}${LOCAL_FEEDS_REALTIME_PATH}`, ['aws-appsync-event-ws', header]);
    client.on('message', (data) => frames.push(JSON.parse(data.toString()) as Record<string, unknown>));
    await new Promise<void>((resolve) => client.on('open', () => resolve()));
    expect(client.protocol).toBe('aws-appsync-event-ws');
    client.send(JSON.stringify({ type: 'subscribe', id: 'too-early', channel: pathNow(), authorization: {} }));
    client.send('not json');
    client.send(JSON.stringify({ type: 'connection_init' }));
    await until(() => frames.length === 1);
    expect(frames[0]).toEqual({ type: 'connection_ack', connectionTimeoutMs: 300_000 });

    await clock.advance(120_000);
    await until(() => frames.length === 3);
    expect(frames.slice(1)).toEqual([{ type: 'ka' }, { type: 'ka' }]);

    client.send(JSON.stringify({ type: 'publish', id: 'p-1', channel: pathNow(), events: ['{}'] }));
    client.send(JSON.stringify({ type: 'unsubscribe', id: 'nobody' }));
    await until(() => frames.length === 5);
    expect(frames[3]).toMatchObject({ type: 'publish_error', id: 'p-1' });
    expect(frames[4]).toMatchObject({ type: 'unsubscribe_error', id: 'nobody' });
    client.terminate();
  });

  it('stops with pages still connected, which see the connection lost', async () => {
    let lost = false;
    const transport = connect(() => { lost = true; });
    await transport.opened;
    transport.subscribe({ path: pathNow(), token: TOKEN, onEvent: () => undefined });
    await until(() => lines.length === 1);

    realtime.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await until(() => lost);
    expect(broker.deliver({ feed: 'order-status', params: PARAMS, envelope: envelope('m-1') })).toBe(0);
  });
});
