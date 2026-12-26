import { IWaldeWSSession } from '@/sdk/domain/ports/in/walde-ws-session';
import { WSClientSession } from './ws-client-session';
import { IWebSocketClient } from '@/sdk/domain/ports/in/web-socket-client';
import type { BackgroundTaskAgent, ChatAttachment, ContextItem } from '@walde.ai/ws-protocol';

interface WaldeWSSessionParams {
  session: WSClientSession;
  client: IWebSocketClient;
}

export class WaldeWSSession implements IWaldeWSSession {
  private readonly session: WSClientSession;
  private readonly client: IWebSocketClient;
  private pendingPong: { resolve: () => void; reject: (error: Error) => void } | null = null;

  constructor(params: WaldeWSSessionParams) {
    this.session = params.session;
    this.client = params.client;
    // A transport close while a ping is in flight rejects the pending promise
    // so the heartbeat provider observes a clean rejection rather than a leak.
    this.client.onClose(() => {
      this.rejectPendingPong(new Error('WebSocket closed before pong arrived'));
    });
  }

  async chatNew(params: {
    chatId?: string;
    message: string;
    agent: string;
    context: ContextItem[];
    attachments?: ChatAttachment[];
    siteId?: string;
    deferOpening?: true;
    seedAssistantMessage?: string;
    boundValues?: Readonly<Record<string, unknown>>;
    profile?: string;
  }): Promise<void> {
    await this.session.send('chat.new', {
      // The hub-created id of the brand-new chat: the caller's durable
      // attachments were uploaded under it at pick time, and the server
      // adopts the identity it is given (generating one when absent).
      ...(params.chatId !== undefined ? { chatId: params.chatId } : {}),
      message: params.message,
      agent: params.agent,
      context: params.context,
      attachments: params.attachments ?? [],
      siteId: params.siteId ?? '',
      // The deferred-opening fields are additive and presence-discriminated:
      // omitted for an immediate opening, exactly one of them for a deferred
      // opening (a seed implies deferred; the validator rejects both).
      ...(params.deferOpening !== undefined ? { deferOpening: params.deferOpening } : {}),
      ...(params.seedAssistantMessage !== undefined ? { seedAssistantMessage: params.seedAssistantMessage } : {}),
      ...(params.boundValues !== undefined ? { boundValues: params.boundValues } : {}),
      ...(params.profile !== undefined ? { profile: params.profile } : {}),
    });
  }

  async chatSend(params: { chatId: string; message: string; attachments?: ChatAttachment[]; siteId?: string }): Promise<void> {
    await this.session.send('chat.send', {
      chatId: params.chatId,
      message: params.message,
      attachments: params.attachments ?? [],
      siteId: params.siteId ?? '',
    });
  }

  async chatAbort(params: { chatId: string }): Promise<void> {
    await this.session.send('chat.abort', { chatId: params.chatId });
  }

  async taskRun(params: { agent: BackgroundTaskAgent; context: ContextItem[]; initialPrompt: string; correlationId: string; continueImplementation?: boolean }): Promise<void> {
    await this.session.send('task.run', {
      agent: params.agent,
      context: params.context,
      initialPrompt: params.initialPrompt,
      correlationId: params.correlationId,
      ...(params.continueImplementation === true ? { continueImplementation: true } : {}),
    });
  }

  async taskCancel(params: { taskId: string }): Promise<void> {
    await this.session.send('task.cancel', { taskId: params.taskId });
  }

  async ping(): Promise<void> {
    // A subsequent ping() while a previous one is pending rejects the previous
    // promise with a "superseded" error before opening the new one, so the
    // heartbeat provider sees a clean rejection rather than a leaked promise.
    if (this.pendingPong !== null) {
      const previous = this.pendingPong;
      this.pendingPong = null;
      previous.reject(new Error('Ping superseded by a newer ping'));
    }
    await this.session.send('ping', {});
    return new Promise<void>((resolve, reject) => {
      this.pendingPong = { resolve, reject };
    });
  }

  onClose(callback: (code: number, reason: string) => void): void {
    this.client.onClose(callback);
  }

  /**
   * Resolves the pending ping promise, if any. Invoked by the `pong` operation
   * listener registered on the protocol in `WebSocketSessionFuture.resolve()`.
   */
  resolvePendingPong(): void {
    if (this.pendingPong !== null) {
      const pending = this.pendingPong;
      this.pendingPong = null;
      pending.resolve();
    }
  }

  private rejectPendingPong(error: Error): void {
    if (this.pendingPong !== null) {
      const pending = this.pendingPong;
      this.pendingPong = null;
      pending.reject(error);
    }
  }

  close(): void {
    this.session.close();
  }
}
