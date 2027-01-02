import { describe, it, expect, vi } from 'vitest';

import { WebSocketSessionFuture } from '@/sdk/infra/futures/web-socket-session-future';
import { WSSessionBuilder } from '@/sdk/infra/futures/ws-session-builder';
import type { IWebSocketClient } from '@/sdk/domain/ports/in/web-socket-client';
import type { IWebSocketClientFactory } from '@/sdk/domain/ports/in/web-socket-client-factory';
import type { TokenProvider } from '@/sdk/domain/ports/in/token-provider';

/**
 * The `onBriefTodos` session-future wiring (spec 01 of the brief progress
 * header series): `WebSocketSessionFuture.resolve()` registers a
 * `CallbackOperationListener` under the additive `brief.todos` operation, so
 * a frame arriving on the connection reaches the callback with the parsed
 * data. Mirrors the `chat.attachment_status` seam: no callback, no listener
 * (the frame is ignored by an older client).
 */

type MessageHandler = (data: string) => void;

class FakeWebSocketClient implements IWebSocketClient {
  readyState = 1;
  private readonly openHandlers: Array<() => void> = [];
  private readonly messageHandlers: Array<MessageHandler> = [];
  private readonly closeHandlers: Array<(code: number, reason: string) => void> = [];
  private readonly errorHandlers: Array<(error: Error) => void> = [];

  onOpen(callback: () => void): void {
    this.openHandlers.push(callback);
  }

  onMessage(callback: (data: string) => void): void {
    this.messageHandlers.push(callback);
  }

  onError(callback: (error: Error) => void): void {
    this.errorHandlers.push(callback);
  }

  onClose(callback: (code: number, reason: string) => void): void {
    this.closeHandlers.push(callback);
  }

  send(_data: string): void {}

  close(): void {
    for (const handler of this.closeHandlers) {
      handler(1000, 'closed');
    }
  }

  /** Test hook: the connection opens synchronously on the next tick. */
  open(): void {
    for (const handler of this.openHandlers) {
      handler();
    }
  }

  /** Test hook: deliver a raw frame as if it arrived on the wire. */
  receive(raw: string): void {
    for (const handler of this.messageHandlers) {
      handler(raw);
    }
  }
}

const tokenProvider: TokenProvider = {
  getIdToken: async () => 'id-token',
  getAccessToken: async () => 'access-token',
};

function makeTransport(): { client: FakeWebSocketClient; factory: IWebSocketClientFactory } {
  const client = new FakeWebSocketClient();
  const factory: IWebSocketClientFactory = {
    create: (_url: string, _protocols: string[]) => {
      // The connect interactor registers its handlers synchronously and the
      // fake opens on the next microtask, so `resolve()` observes a full
      // open handshake.
      setTimeout(() => client.open(), 0);
      return client;
    },
  };
  return { client, factory };
}

function makeFuture(callback: ((data: unknown) => void) | undefined, estimateCallback: ((data: unknown) => void) | undefined = undefined, inboxCallback: ((data: unknown) => void) | undefined = undefined): { future: WebSocketSessionFuture; client: FakeWebSocketClient } {
  const { client, factory } = makeTransport();
  const future = new WebSocketSessionFuture({
    // The future's `parent` is only carried through to the resolved session's
    // own futures; a minimal stand-in keeps the test on the wiring path.
    parent: {} as never,
    wsEndpoint: 'ws://localhost:1234',
    tokenProvider,
    webSocketClientFactory: factory,
    chatMessageCallback: undefined,
    chatStreamCallback: undefined,
    chatStreamEndCallback: undefined,
    chatThinkingCallback: undefined,
    chatMessageCompleteCallback: undefined,
    chatCreatedCallback: undefined,
    chatReadyCallback: undefined,
    chatStatusCallback: undefined,
    chatAttachmentStatusCallback: undefined,
    chatCostEstimateCallback: undefined,
    chatTerminatedCallback: undefined,
    chatAbortAckCallback: undefined,
    taskStartedCallback: undefined,
    taskCancelledCallback: undefined,
    taskCompletedCallback: undefined,
    taskFailedCallback: undefined,
    briefUpdatedCallback: undefined,
    briefTodosCallback: callback as never,
    estimateUpdatedCallback: estimateCallback as never,
    inboxChangedCallback: inboxCallback as never,
    uiNavCallback: undefined,
    errorCallback: undefined,
    pongCallback: undefined,
    closeCallback: undefined,
  });
  return { future, client };
}

const TODOS_FRAME = JSON.stringify({
  op: 'brief.todos',
  data: {
    briefId: 'brief-1',
    todos: {
      items: [
        { text: 'Load and review the brief', status: 'done' },
        { text: 'Generate the React layout', status: 'in_progress' },
      ],
      startedAt: '2026-10-04T11:00:00.000Z',
    },
  },
});

describe('WebSocketSessionFuture onBriefTodos wiring', () => {
  it('delivers a brief.todos frame to the registered callback with the parsed data', async () => {
    const callback = vi.fn();
    const { future, client } = makeFuture(callback);

    const result = await future.resolve();
    expect(result.isOk()).toBe(true);

    client.receive(TODOS_FRAME);
    // The session-future dispatches the frame through a floating promise;
    // flush the microtask queue before asserting.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith({
      briefId: 'brief-1',
      todos: {
        items: [
          { text: 'Load and review the brief', status: 'done' },
          { text: 'Generate the React layout', status: 'in_progress' },
        ],
        startedAt: '2026-10-04T11:00:00.000Z',
      },
    });
  });

  it('resolves without a callback and ignores the frame (the older-client seam)', async () => {
    const { future, client } = makeFuture(undefined);

    const result = await future.resolve();
    expect(result.isOk()).toBe(true);

    // No listener is registered under brief.todos; the client-mode protocol
    // silently ignores the frame instead of throwing.
    expect(() => client.receive(TODOS_FRAME)).not.toThrow();
  });
});

const ESTIMATE_FRAME = JSON.stringify({
  op: 'estimate.updated',
  data: { estimateId: 'estimate-1', state: 'READY' },
});

describe('WebSocketSessionFuture onEstimateUpdated wiring', () => {
  it('delivers an estimate.updated frame to the registered callback with the parsed data', async () => {
    const callback = vi.fn();
    const { future, client } = makeFuture(undefined, callback);

    const result = await future.resolve();
    expect(result.isOk()).toBe(true);

    client.receive(ESTIMATE_FRAME);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith({ estimateId: 'estimate-1', state: 'READY' });
  });

  it('resolves without a callback and ignores the frame (the older-client seam)', async () => {
    const { future, client } = makeFuture(undefined);

    const result = await future.resolve();
    expect(result.isOk()).toBe(true);

    expect(() => client.receive(ESTIMATE_FRAME)).not.toThrow();
  });
});

describe('WebSocketSessionFuture onInboxChanged wiring', () => {
  it('tells the registered callback that the list of conversations has changed', async () => {
    const callback = vi.fn();
    const { future, client } = makeFuture(undefined, undefined, callback);
    expect((await future.resolve()).isOk()).toBe(true);

    client.receive(JSON.stringify({ op: 'inbox.changed', data: {} }));

    await vi.waitFor(() => expect(callback.mock.calls).toEqual([[{}]]));
  });
});

function makeBuilder(): { builder: WSSessionBuilder; client: FakeWebSocketClient } {
  const { client, factory } = makeTransport();
  return { client, builder: new WSSessionBuilder({ parent: {} as never, wsEndpoint: 'ws://localhost:1234', tokenProvider, webSocketClientFactory: factory }) };
}

describe('WSSessionBuilder onCaseUpdated', () => {
  const change = { caseId: 'case-1', siteId: 'site-shop', updatedAt: '2026-12-24T20:15:00.000Z' };

  it('gives the callback the case that changed', async () => {
    const callback = vi.fn();
    const { builder, client } = makeBuilder();
    expect((await builder.onCaseUpdated(callback).connect().resolve()).isOk()).toBe(true);

    client.receive(JSON.stringify({ op: 'case.updated', data: change }));

    await vi.waitFor(() => expect(callback.mock.calls).toEqual([[change]]));
  });

  it('ignores the frame without a callback, and goes on with the next one', async () => {
    const inbox = vi.fn();
    const { builder, client } = makeBuilder();
    expect((await builder.onInboxChanged(inbox).connect().resolve()).isOk()).toBe(true);

    client.receive(JSON.stringify({ op: 'case.updated', data: change }));
    client.receive(JSON.stringify({ op: 'inbox.changed', data: {} }));

    await vi.waitFor(() => expect(inbox).toHaveBeenCalledTimes(1));
  });
});

describe('WSSessionBuilder onWorkflowRequest', () => {
  const request = {
    ...{ chatId: 'chat-1', requestId: 'request-1', requestedAt: '2026-12-25T10:00:09.000Z', state: 'open', title: 'Pizza order', place: 'Pizzeria Anna', stage: 'prod' },
    ...{ message: 'Three pizzas.', values: [{ label: 'Items', lines: ['Product Margherita, Quantity 3'] }], files: [] },
    ...{ person: { email: 'anna@example.com', name: 'Anna', isYou: true }, canAnswer: true, answerUntil: '2026-12-25T11:00:10.500Z', tryEndsAt: '', channel: 'hub', case: null, refusal: '' },
  };

  it('hands over the question about a start', async () => {
    const callback = vi.fn();
    const { builder, client } = makeBuilder();
    expect((await builder.onWorkflowRequest(callback).connect().resolve()).isOk()).toBe(true);

    client.receive(JSON.stringify({ op: 'chat.workflow_request', data: request }));

    await vi.waitFor(() => expect(callback.mock.calls).toEqual([[request]]));
  });

  // What an open tab does whose code is older than the platform.
  it.each(['chat.workflow_request', 'chat.of_the_future'])('ignores %s without a callback, and goes on with the next frame', async (op) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const inbox = vi.fn();
    const { builder, client } = makeBuilder();
    expect((await builder.onInboxChanged(inbox).connect().resolve()).isOk()).toBe(true);

    client.receive(JSON.stringify({ op, data: request }));
    client.receive(JSON.stringify({ op: 'inbox.changed', data: {} }));

    await vi.waitFor(() => expect(inbox).toHaveBeenCalledTimes(1));
    logged.mockRestore();
  });
});

describe('WSSessionBuilder onCallState, onCallLine and onCallEnded', () => {
  const call = { chatId: 'chat-1', callId: 'call-1' };
  const frames = {
    'call.state': { ...call, state: 'of-the-future', working: true },
    'call.line': { ...call, line: { seq: 1, at: '2026-12-30T10:00:02.000Z', speaker: 'voice', text: 'Hello.' } },
    'call.ended': { ...call, endReason: 'person-hung-up' },
  };

  it('gives each callback its frame, and goes on after frames that are malformed or unknown', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const [onState, onLine, onEnded, onClose] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const { builder, client } = makeBuilder();
    expect((await builder.onCallState(onState).onCallLine(onLine).onCallEnded(onEnded).onClose(onClose).connect().resolve()).isOk()).toBe(true);

    for (const op of Object.keys(frames)) {
      client.receive(JSON.stringify({ op, data: call }));
      client.receive(JSON.stringify({ op, data: null }));
    }
    client.receive(JSON.stringify({ op: 'call.of_the_future', data: call }));
    client.receive('{"op":"call.line"');
    Object.entries(frames).forEach(([op, data]) => client.receive(JSON.stringify({ op, data })));

    await vi.waitFor(() => expect(onEnded.mock.calls).toEqual([[frames['call.ended']]]));
    expect(onState.mock.calls).toEqual([[frames['call.state']]]);
    expect(onLine.mock.calls).toEqual([[frames['call.line']]]);
    expect(onClose).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it('ignores the frames without a callback', async () => {
    const inbox = vi.fn();
    const { builder, client } = makeBuilder();
    expect((await builder.onInboxChanged(inbox).connect().resolve()).isOk()).toBe(true);

    Object.entries(frames).forEach(([op, data]) => client.receive(JSON.stringify({ op, data })));
    client.receive(JSON.stringify({ op: 'inbox.changed', data: {} }));

    await vi.waitFor(() => expect(inbox).toHaveBeenCalledTimes(1));
  });
});
