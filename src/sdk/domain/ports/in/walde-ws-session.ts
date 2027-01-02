import type { BackgroundTaskAgent, ChatAttachment, ContextItem } from '@walde.ai/ws-protocol';

export interface IWaldeWSSession {
  chatNew(params: {
    chatId?: string;
    message: string;
    agent: string;
    context: ContextItem[];
    attachments?: ChatAttachment[];
    siteId?: string;
    /**
     * The plain deferred opening: the server bootstraps the agent host but
     * runs no opening model turn. Presence-discriminated exactly as on the
     * wire (the literal `true`).
     */
    deferOpening?: true;
    /**
     * The seed deferred opening: implies deferred, and the text is persisted
     * to the transcript as the conversation's first, client-authored
     * assistant message (the fixed greeting of the instant Start-brief flow).
     */
    seedAssistantMessage?: string;
    /**
     * The values that the limits of the agent's connectors take, by name.
     * They come from your code, never from what a person or a model wrote, and
     * only a member with `siteAgent:setValues` may give any. Absent means none.
     */
    boundValues?: Readonly<Record<string, unknown>>;
    /**
     * With `agent: 'tenant'`: the profile of an agent of the business, as
     * `admin.site({ id }).agents()` lists it, on the site `siteId`. Such a
     * conversation takes an empty `context` and, where the code names its
     * `chatId`, a new UUID.
     */
    profile?: string;
  }): Promise<void>;
  chatSend(params: { chatId: string; message: string; attachments?: ChatAttachment[]; siteId?: string }): Promise<void>;
  chatAbort(params: { chatId: string }): Promise<void>;
  /**
   * Launches a background task (`task.run`). `continueImplementation`
   * (issue #1347) marks a continuation launch of an interrupted
   * implementation: the launcher clones the brief's work branch
   * `walde/brief-{briefId}` instead of `prod`. Absent means an ordinary
   * launch.
   */
  taskRun(params: { agent: BackgroundTaskAgent; context: ContextItem[]; initialPrompt: string; correlationId: string; continueImplementation?: boolean }): Promise<void>;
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
