import { describe, it, expect, vi } from 'vitest';

import { WebSocketSessionFuture } from '@/sdk/infra/futures/web-socket-session-future';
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

function makeFuture(callback: ((data: unknown) => void) | undefined, estimateCallback: ((data: unknown) => void) | undefined = undefined): { future: WebSocketSessionFuture; client: FakeWebSocketClient } {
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
