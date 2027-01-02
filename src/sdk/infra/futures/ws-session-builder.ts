import { IWebSocketClientFactory } from '@/sdk/domain/ports/in/web-socket-client-factory';
import { TokenProvider } from '@/sdk/domain/ports/in/token-provider';
import { InboxChangedData, CaseUpdatedData, ChatWorkflowRequestData, CallStateData, CallLineData, CallEndedData, ChatSendData, ChatStreamData, ChatStreamEndData, ChatThinkingData, ChatMessageCompleteData, ChatCreatedData, ChatReadyData, ChatStatusData, ChatAttachmentStatusData, ChatCostEstimateData, ChatTerminatedData, ChatAbortAckData, TaskStartedData, TaskCancelledData, TaskCompletedData, TaskFailedData, BriefUpdatedData, BriefTodosData, EstimateUpdatedData, UiNavData, ErrorData, PongData } from '@walde.ai/ws-protocol';
import { WebSocketSessionFuture } from './web-socket-session-future';
import type { WaldeAdmin } from './walde-admin-future';

interface WSSessionBuilderConfig {
  parent: WaldeAdmin;
  wsEndpoint: string;
  tokenProvider: TokenProvider;
  webSocketClientFactory: IWebSocketClientFactory;
}

export class WSSessionBuilder {
  private readonly config: WSSessionBuilderConfig;
  private chatMessageCallback: ((data: ChatSendData) => void) | undefined;
  private chatStreamCallback: ((data: ChatStreamData) => void) | undefined;
  private chatStreamEndCallback: ((data: ChatStreamEndData) => void) | undefined;
  private chatThinkingCallback: ((data: ChatThinkingData) => void) | undefined;
  private chatMessageCompleteCallback: ((data: ChatMessageCompleteData) => void) | undefined;
  private chatCreatedCallback: ((data: ChatCreatedData) => void) | undefined;
  private chatReadyCallback: ((data: ChatReadyData) => void) | undefined;
  private chatStatusCallback: ((data: ChatStatusData) => void) | undefined;
  private chatAttachmentStatusCallback: ((data: ChatAttachmentStatusData) => void) | undefined;
  private chatCostEstimateCallback: ((data: ChatCostEstimateData) => void) | undefined;
  private chatTerminatedCallback: ((data: ChatTerminatedData) => void) | undefined;
  private chatAbortAckCallback: ((data: ChatAbortAckData) => void) | undefined;
  private taskStartedCallback: ((data: TaskStartedData) => void) | undefined;
  private taskCancelledCallback: ((data: TaskCancelledData) => void) | undefined;
  private taskCompletedCallback: ((data: TaskCompletedData) => void) | undefined;
  private taskFailedCallback: ((data: TaskFailedData) => void) | undefined;
  private briefUpdatedCallback: ((data: BriefUpdatedData) => void) | undefined;
  private briefTodosCallback: ((data: BriefTodosData) => void) | undefined;
  private estimateUpdatedCallback: ((data: EstimateUpdatedData) => void) | undefined;
  private inboxChangedCallback: ((data: InboxChangedData) => void) | undefined;
  private caseUpdatedCallback: ((data: CaseUpdatedData) => void) | undefined;
  private workflowRequestCallback: ((data: ChatWorkflowRequestData) => void) | undefined;
  private callStateCallback: ((data: CallStateData) => void) | undefined;
  private callLineCallback: ((data: CallLineData) => void) | undefined;
  private callEndedCallback: ((data: CallEndedData) => void) | undefined;
  private uiNavCallback: ((data: UiNavData) => void) | undefined;
  private errorCallback: ((data: ErrorData) => void) | undefined;
  private pongCallback: ((data: PongData) => void) | undefined;
  private closeCallback: ((code: number, reason: string) => void) | undefined;

  constructor(config: WSSessionBuilderConfig) {
    this.config = config;
  }

  onChatMessage(callback: (data: ChatSendData) => void): WSSessionBuilder {
    this.chatMessageCallback = callback;
    return this;
  }

  onChatStream(callback: (data: ChatStreamData) => void): WSSessionBuilder {
    this.chatStreamCallback = callback;
    return this;
  }

  onChatStreamEnd(callback: (data: ChatStreamEndData) => void): WSSessionBuilder {
    this.chatStreamEndCallback = callback;
    return this;
  }

  onChatThinking(callback: (data: ChatThinkingData) => void): WSSessionBuilder {
    this.chatThinkingCallback = callback;
    return this;
  }

  onChatMessageComplete(callback: (data: ChatMessageCompleteData) => void): WSSessionBuilder {
    this.chatMessageCompleteCallback = callback;
    return this;
  }

  onChatCreated(callback: (data: ChatCreatedData) => void): WSSessionBuilder {
    this.chatCreatedCallback = callback;
    return this;
  }

  onChatReady(callback: (data: ChatReadyData) => void): WSSessionBuilder {
    this.chatReadyCallback = callback;
    return this;
  }

  onChatStatus(callback: (data: ChatStatusData) => void): WSSessionBuilder {
    this.chatStatusCallback = callback;
    return this;
  }

  onChatAttachmentStatus(callback: (data: ChatAttachmentStatusData) => void): WSSessionBuilder {
    this.chatAttachmentStatusCallback = callback;
    return this;
  }

  onChatCostEstimate(callback: (data: ChatCostEstimateData) => void): WSSessionBuilder {
    this.chatCostEstimateCallback = callback;
    return this;
  }

  onChatTerminated(callback: (data: ChatTerminatedData) => void): WSSessionBuilder {
    this.chatTerminatedCallback = callback;
    return this;
  }

  onChatAbortAck(callback: (data: ChatAbortAckData) => void): WSSessionBuilder {
    this.chatAbortAckCallback = callback;
    return this;
  }

  onTaskStarted(callback: (data: TaskStartedData) => void): WSSessionBuilder {
    this.taskStartedCallback = callback;
    return this;
  }

  onTaskCancelled(callback: (data: TaskCancelledData) => void): WSSessionBuilder {
    this.taskCancelledCallback = callback;
    return this;
  }

  onTaskCompleted(callback: (data: TaskCompletedData) => void): WSSessionBuilder {
    this.taskCompletedCallback = callback;
    return this;
  }

  onTaskFailed(callback: (data: TaskFailedData) => void): WSSessionBuilder {
    this.taskFailedCallback = callback;
    return this;
  }

  onBriefUpdated(callback: (data: BriefUpdatedData) => void): WSSessionBuilder {
    this.briefUpdatedCallback = callback;
    return this;
  }

  onBriefTodos(callback: (data: BriefTodosData) => void): WSSessionBuilder {
    this.briefTodosCallback = callback;
    return this;
  }

  onEstimateUpdated(callback: (data: EstimateUpdatedData) => void): WSSessionBuilder {
    this.estimateUpdatedCallback = callback;
    return this;
  }

  /** The caller's list of conversations has changed: read it again. */
  onInboxChanged(callback: (data: InboxChangedData) => void): WSSessionBuilder {
    this.inboxChangedCallback = callback;
    return this;
  }

  /** A case of the tenant has a new entry: read it again if it is on the screen. */
  onCaseUpdated(callback: (data: CaseUpdatedData) => void): WSSessionBuilder {
    this.caseUpdatedCallback = callback;
    return this;
  }

  /** A start of a workflow that Walde's agent asks for in a conversation, as it is now: a question that waits for the caller, or what became of it. */
  onWorkflowRequest(callback: (data: ChatWorkflowRequestData) => void): WSSessionBuilder {
    this.workflowRequestCallback = callback;
    return this;
  }

  /** How a voice call of the caller stands, and whether the agent works on something said in it. A newer platform can send a state that this SDK does not name. */
  onCallState(callback: (data: CallStateData) => void): WSSessionBuilder {
    this.callStateCallback = callback;
    return this;
  }

  /** Something was said in a voice call of the caller. A line that comes again has the same `seq`. */
  onCallLine(callback: (data: CallLineData) => void): WSSessionBuilder {
    this.callLineCallback = callback;
    return this;
  }

  /** A voice call of the caller is over. The answers that its agent still gives come in the chat. */
  onCallEnded(callback: (data: CallEndedData) => void): WSSessionBuilder {
    this.callEndedCallback = callback;
    return this;
  }

  onUiNav(callback: (data: UiNavData) => void): WSSessionBuilder {
    this.uiNavCallback = callback;
    return this;
  }

  onError(callback: (data: ErrorData) => void): WSSessionBuilder {
    this.errorCallback = callback;
    return this;
  }

  onPong(callback: (data: PongData) => void): WSSessionBuilder {
    this.pongCallback = callback;
    return this;
  }

  onClose(callback: (code: number, reason: string) => void): WSSessionBuilder {
    this.closeCallback = callback;
    return this;
  }

  connect(): WebSocketSessionFuture {
    return new WebSocketSessionFuture({
      parent: this.config.parent,
      wsEndpoint: this.config.wsEndpoint,
      tokenProvider: this.config.tokenProvider,
      webSocketClientFactory: this.config.webSocketClientFactory,
      chatMessageCallback: this.chatMessageCallback,
      chatStreamCallback: this.chatStreamCallback,
      chatStreamEndCallback: this.chatStreamEndCallback,
      chatThinkingCallback: this.chatThinkingCallback,
      chatMessageCompleteCallback: this.chatMessageCompleteCallback,
      chatCreatedCallback: this.chatCreatedCallback,
      chatReadyCallback: this.chatReadyCallback,
      chatStatusCallback: this.chatStatusCallback,
      chatAttachmentStatusCallback: this.chatAttachmentStatusCallback,
      chatCostEstimateCallback: this.chatCostEstimateCallback,
      chatTerminatedCallback: this.chatTerminatedCallback,
      chatAbortAckCallback: this.chatAbortAckCallback,
      taskStartedCallback: this.taskStartedCallback,
      taskCancelledCallback: this.taskCancelledCallback,
      taskCompletedCallback: this.taskCompletedCallback,
      taskFailedCallback: this.taskFailedCallback,
      briefUpdatedCallback: this.briefUpdatedCallback,
      briefTodosCallback: this.briefTodosCallback,
      estimateUpdatedCallback: this.estimateUpdatedCallback,
      inboxChangedCallback: this.inboxChangedCallback,
      caseUpdatedCallback: this.caseUpdatedCallback,
      workflowRequestCallback: this.workflowRequestCallback,
      callStateCallback: this.callStateCallback,
      callLineCallback: this.callLineCallback,
      callEndedCallback: this.callEndedCallback,
      uiNavCallback: this.uiNavCallback,
      errorCallback: this.errorCallback,
      pongCallback: this.pongCallback,
      closeCallback: this.closeCallback,
    });
  }
}
