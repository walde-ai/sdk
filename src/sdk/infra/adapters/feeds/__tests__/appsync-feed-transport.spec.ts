import { describe, expect, it } from 'vitest';

import { decodeFeedToken, encodeFeedToken } from '@/sdk/domain/entities/feed-token';
import type { IWebSocketClient } from '@/sdk/domain/ports/in/web-socket-client';
import type { IFeedTransport } from '@/sdk/domain/ports/out/feed-transport';
import { ManualClock, settle } from '@/sdk/domain/interactors/feeds/__tests__/feed-session-fakes';
import { AppSyncFeedTransportFactory } from '../appsync-feed-transport';

const ENDPOINT = {
  httpHost: 'abc.appsync-api.eu-central-1.amazonaws.com',
  realtimeUrl: 'wss://abc.appsync-realtime-api.eu-central-1.amazonaws.com/event/realtime',
};
const TOKEN = encodeFeedToken({ idToken: 'id-token', params: {} });
const PATH = `/order-status/1998000/${'a'.repeat(48)}`;

/** A socket a test plays the server of. */
class FakeSocket implements IWebSocketClient {
  readyState = 1;
  closed = false;
  readonly sent: Array<Record<string, unknown>> = [];
  private readonly listeners: { open: () => void; message: (data: string) => void; close: (code: number, reason: string) => void } = {
    open: () => undefined,
    message: () => undefined,
    close: () => undefined,
  };

  onOpen(callback: () => void): void { this.listeners.open = callback; }
  onMessage(callback: (data: string) => void): void { this.listeners.message = callback; }
  onError(): void { /* a close follows */ }
  onClose(callback: (code: number, reason: string) => void): void { this.listeners.close = callback; }
  send(data: string): void { this.sent.push(JSON.parse(data) as Record<string, unknown>); }
  close(): void { this.closed = true; }

  open(): void { this.listeners.open(); }
  receive(frame: Record<string, unknown>): void { this.listeners.message(JSON.stringify(frame)); }
  receiveText(text: string): void { this.listeners.message(text); }
  end(): void { this.listeners.close(1006, ''); }
  sentOf(type: string): Array<Record<string, unknown>> { return this.sent.filter((frame) => frame.type === type); }
}

interface Rig {
  readonly clock: ManualClock;
  readonly socket: FakeSocket;
  readonly transport: IFeedTransport;
  readonly created: Array<{ readonly url: string; readonly protocols: string[] }>;
  readonly lost: string[];
}

function connect(): Rig {
  const clock = new ManualClock();
  const socket = new FakeSocket();
  const created: Rig['created'] = [];
  const lost: string[] = [];
  const factory = new AppSyncFeedTransportFactory({
    webSockets: {
      create: (url, protocols) => {
        created.push({ url, protocols });
        return socket;
      },
    },
    isSupported: () => true,
    clock,
  });
  const transport = factory.connect({ endpoint: ENDPOINT, token: TOKEN, onLost: () => lost.push('lost') });
  return { clock, socket, transport, created, lost };
}

async function connected(): Promise<Rig> {
  const rig = connect();
  rig.socket.open();
  rig.socket.receive({ type: 'connection_ack', connectionTimeoutMs: 300_000 });
  expect(await rig.transport.opened).toBe(true);
  return rig;
}

describe('AppSyncFeedTransport: the connection', () => {
  it('presents the host and the token in a subprotocol, and starts with connection_init', async () => {
    const { created, socket, transport } = connect();
    expect(created).toHaveLength(1);
    expect(created[0].url).toBe(ENDPOINT.realtimeUrl);
    const [protocol, header] = created[0].protocols;
    expect(protocol).toBe('aws-appsync-event-ws');
    expect(header).toMatch(/^header-[A-Za-z0-9_-]+$/);
    expect(JSON.parse(Buffer.from(header.slice('header-'.length), 'base64url').toString('utf8'))).toEqual({ host: ENDPOINT.httpHost, Authorization: TOKEN });

    socket.open();
    expect(socket.sent).toEqual([{ type: 'connection_init' }]);
    socket.receive({ type: 'connection_ack', connectionTimeoutMs: 300_000 });
    expect(await transport.opened).toBe(true);
  });

  it('fails on a refusal, which AppSync sends before it closes', async () => {
    const { socket, transport, lost } = connect();
    socket.open();
    socket.receive({ type: 'connection_error', errors: [{ errorType: 'UnauthorizedException', errorCode: 401 }] });
    socket.end();

    expect(await transport.opened).toBe(false);
    expect(socket.closed).toBe(true);
    expect(lost).toEqual([]);
  });

  it('fails when the socket closes, and when nothing answers within fifteen seconds', async () => {
    const closed = connect();
    closed.socket.end();
    expect(await closed.transport.opened).toBe(false);

    const silent = connect();
    silent.socket.open();
    await silent.clock.advance(14_999);
    expect(silent.socket.closed).toBe(false);
    await silent.clock.advance(1);
    expect(await silent.transport.opened).toBe(false);
    expect(silent.socket.closed).toBe(true);
  });

  it('fails when the runtime cannot make a socket for the address', async () => {
    const factory = new AppSyncFeedTransportFactory({
      webSockets: { create: () => { throw new SyntaxError('Invalid URL'); } },
      isSupported: () => true,
      clock: new ManualClock(),
    });
    expect(await factory.connect({ endpoint: ENDPOINT, token: TOKEN, onLost: () => undefined }).opened).toBe(false);
  });

  it('says once that an accepted connection was lost', async () => {
    const { socket, transport, lost } = await connected();
    const pending = transport.subscribe({ path: PATH, token: TOKEN, onEvent: () => undefined });
    socket.end();
    socket.end();

    expect(lost).toEqual(['lost']);
    expect(await pending.answer).toBe('failed');
    expect(await transport.subscribe({ path: PATH, token: TOKEN, onEvent: () => undefined }).answer).toBe('failed');
  });

  it('says nothing when the page closes it', async () => {
    const { socket, transport, lost, clock } = await connected();
    transport.close();
    socket.end();

    expect(lost).toEqual([]);
    expect(clock.nextDelayMs()).toBeNull();
  });

  it('counts a connection as lost after the silence its acknowledgement allows, which any frame ends', async () => {
    const { socket, lost, clock } = await connected();
    await clock.advance(299_000);
    socket.receive({ type: 'ka' });
    await clock.advance(299_999);
    expect(lost).toEqual([]);
    await clock.advance(1);

    expect(lost).toEqual(['lost']);
    expect(socket.closed).toBe(true);
  });
});

describe('AppSyncFeedTransport: a subscription', () => {
  it('asks with the host and its own token, and is accepted', async () => {
    const { socket, transport } = await connected();
    const token = encodeFeedToken({ idToken: 'another', params: { orderId: 'o-1' } });
    const subscription = transport.subscribe({ path: PATH, token, onEvent: () => undefined });
    const [asked] = socket.sentOf('subscribe');

    expect(asked).toEqual({ type: 'subscribe', id: expect.any(String), channel: PATH, authorization: { host: ENDPOINT.httpHost, Authorization: token } });
    expect(decodeFeedToken((asked.authorization as { Authorization: string }).Authorization)?.params).toEqual({ orderId: 'o-1' });
    socket.receive({ type: 'subscribe_success', id: asked.id });
    expect(await subscription.answer).toBe('accepted');
  });

  it.each([
    ['UnauthorizedException', 'refused'],
    ['AuthorizerFailureException', 'failed'],
    ['BadRequestException', 'failed'],
  ])('answers %s as %s, and keeps the connection', async (errorType, expected) => {
    const { socket, transport, lost } = await connected();
    const subscription = transport.subscribe({ path: PATH, token: TOKEN, onEvent: () => undefined });
    socket.receive({ type: 'subscribe_error', id: socket.sentOf('subscribe')[0].id, errors: [{ errorType, message: 'no' }] });

    expect(await subscription.answer).toBe(expected);
    expect(lost).toEqual([]);
  });

  it('fails when nothing answers within fifteen seconds, and takes the subscription back', async () => {
    const { socket, transport, clock } = await connected();
    const subscription = transport.subscribe({ path: PATH, token: TOKEN, onEvent: () => undefined });
    await clock.advance(15_000);

    expect(await subscription.answer).toBe('failed');
    expect(socket.sentOf('unsubscribe')).toEqual([{ type: 'unsubscribe', id: socket.sentOf('subscribe')[0].id }]);
  });

  it('hands over an event as a string and as a list, each to its own subscription', async () => {
    const { socket, transport } = await connected();
    const first: string[] = [];
    const second: string[] = [];
    transport.subscribe({ path: PATH, token: TOKEN, onEvent: (text) => first.push(text) });
    transport.subscribe({ path: PATH, token: TOKEN, onEvent: (text) => second.push(text) });
    const [firstId, secondId] = socket.sentOf('subscribe').map(({ id }) => id);

    socket.receive({ type: 'data', id: firstId, event: '{"n":1}' });
    socket.receive({ type: 'data', id: secondId, event: ['{"n":2}', '{"n":3}'] });
    socket.receive({ type: 'data', id: 'unknown', event: '{"n":4}' });
    socket.receive({ type: 'data', id: firstId, event: 5 });
    socket.receiveText('not json');

    expect(first).toEqual(['{"n":1}']);
    expect(second).toEqual(['{"n":2}', '{"n":3}']);
  });

  it('hands over nothing after it was cancelled', async () => {
    const { socket, transport } = await connected();
    const events: string[] = [];
    const subscription = transport.subscribe({ path: PATH, token: TOKEN, onEvent: (text) => events.push(text) });
    const { id } = socket.sentOf('subscribe')[0];
    socket.receive({ type: 'subscribe_success', id });
    subscription.cancel();
    subscription.cancel();
    socket.receive({ type: 'data', id, event: '{"n":1}' });

    expect(events).toEqual([]);
    expect(socket.sentOf('unsubscribe')).toEqual([{ type: 'unsubscribe', id }]);
  });

  it('takes back a subscription that was cancelled before AppSync accepted it', async () => {
    const { socket, transport } = await connected();
    const subscription = transport.subscribe({ path: PATH, token: TOKEN, onEvent: () => undefined });
    const { id } = socket.sentOf('subscribe')[0];
    subscription.cancel();
    expect(await subscription.answer).toBe('failed');
    socket.receive({ type: 'subscribe_success', id });
    await settle();

    expect(socket.sentOf('unsubscribe')).toHaveLength(2);
  });
});
