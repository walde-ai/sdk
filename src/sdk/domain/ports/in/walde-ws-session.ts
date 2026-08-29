import type { BackgroundTaskAgent, ChatAttachment, ContextItem } from '@walde.ai/ws-protocol';

export interface IWaldeWSSession {
  chatNew(params: { chatId?: string; message: string; agent: string; context: ContextItem[]; attachments?: ChatAttachment[]; siteId?: string }): Promise<void>;
  chatSend(params: { chatId: string; message: string; attachments?: ChatAttachment[]; siteId?: string }): Promise<void>;
  chatAbort(params: { chatId: string }): Promise<void>;
  taskRun(params: { agent: BackgroundTaskAgent; context: ContextItem[]; initialPrompt: string; correlationId: string }): Promise<void>;
  taskCancel(params: { taskId: string }): Promise<void>;
  /**
   * Sends an application-level `ping` frame and returns a promise that resolves
   * when the matching `pong` arrives. The deadline is enforced by the caller
   * (the heartbeat provider), not by the SDK. A `ping()` call while a previous
   * one is still pending rejects the previous promise with a "superseded"
   * error before opening the new one.
   */
  ping(): Promise<void>;
  /**
   * Registers a single late-close callback that fires when the underlying
   * transport is closed after the initial connect has succeeded. Distinct from
   * the connect-timeout close registration inside `WebSocketConnect.execute`.
   */
  onClose(callback: (code: number, reason: string) => void): void;
  close(): void;
}
