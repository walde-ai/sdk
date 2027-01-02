import { Future, Result, ok, err } from '@/std';
import { IWebSocketClientFactory } from '@/sdk/domain/ports/in/web-socket-client-factory';
import { TokenProvider } from '@/sdk/domain/ports/in/token-provider';
import { IWaldeWSSession } from '@/sdk/domain/ports/in/walde-ws-session';
import { WebSocketConnect } from '@/sdk/domain/interactors/ws-connect';
import { WSProtocolV20260411, IWSOperationListener, IWSSession, ProtocolV20260411Operations, InboxChangedData, CaseUpdatedData, ChatWorkflowRequestData, CallStateData, CallLineData, CallEndedData, ChatSendData, ChatStreamData, ChatStreamEndData, ChatThinkingData, ChatMessageCompleteData, ChatCreatedData, ChatReadyData, ChatStatusData, ChatAttachmentStatusData, ChatCostEstimateData, ChatTerminatedData, ChatAbortAckData, TaskStartedData, TaskCancelledData, TaskCompletedData, TaskFailedData, BriefUpdatedData, BriefTodosData, EstimateUpdatedData, UiNavData, ErrorData, PongData, WS_PROTOCOL_V20260411_NAME } from '@walde.ai/ws-protocol';
import { WSClientSession } from '../sessions/ws-client-session';
import { WaldeWSSession } from '../sessions/walde-ws-session';
import type { WaldeAdmin } from './walde-admin-future';

interface WebSocketSessionFutureConfig {
  parent: WaldeAdmin;
  wsEndpoint: string;
  tokenProvider: TokenProvider;
  webSocketClientFactory: IWebSocketClientFactory;
  chatMessageCallback: ((data: ChatSendData) => void) | undefined;
  chatStreamCallback: ((data: ChatStreamData) => void) | undefined;
  chatStreamEndCallback: ((data: ChatStreamEndData) => void) | undefined;
  chatThinkingCallback: ((data: ChatThinkingData) => void) | undefined;
  chatMessageCompleteCallback: ((data: ChatMessageCompleteData) => void) | undefined;
  chatCreatedCallback: ((data: ChatCreatedData) => void) | undefined;
  chatReadyCallback: ((data: ChatReadyData) => void) | undefined;
  chatStatusCallback: ((data: ChatStatusData) => void) | undefined;
  chatAttachmentStatusCallback: ((data: ChatAttachmentStatusData) => void) | undefined;
  chatCostEstimateCallback: ((data: ChatCostEstimateData) => void) | undefined;
  chatTerminatedCallback: ((data: ChatTerminatedData) => void) | undefined;
  chatAbortAckCallback: ((data: ChatAbortAckData) => void) | undefined;
  taskStartedCallback: ((data: TaskStartedData) => void) | undefined;
  taskCancelledCallback: ((data: TaskCancelledData) => void) | undefined;
  taskCompletedCallback: ((data: TaskCompletedData) => void) | undefined;
  taskFailedCallback: ((data: TaskFailedData) => void) | undefined;
  briefUpdatedCallback: ((data: BriefUpdatedData) => void) | undefined;
  briefTodosCallback: ((data: BriefTodosData) => void) | undefined;
  estimateUpdatedCallback: ((data: EstimateUpdatedData) => void) | undefined;
  inboxChangedCallback?: ((data: InboxChangedData) => void) | undefined;
  caseUpdatedCallback?: ((data: CaseUpdatedData) => void) | undefined;
  workflowRequestCallback?: ((data: ChatWorkflowRequestData) => void) | undefined;
  callStateCallback?: ((data: CallStateData) => void) | undefined;
  callLineCallback?: ((data: CallLineData) => void) | undefined;
  callEndedCallback?: ((data: CallEndedData) => void) | undefined;
  uiNavCallback: ((data: UiNavData) => void) | undefined;
  errorCallback: ((data: ErrorData) => void) | undefined;
  pongCallback: ((data: PongData) => void) | undefined;
  closeCallback: ((code: number, reason: string) => void) | undefined;
}

class CallbackOperationListener<T> implements IWSOperationListener<T, ProtocolV20260411Operations> {
  private readonly callback: (data: T) => void;

  constructor(callback: (data: T) => void) {
    this.callback = callback;
  }

  async handle(params: { session: IWSSession<ProtocolV20260411Operations>; data: T }): Promise<void> {
    this.callback(params.data);
  }
}

export class WebSocketSessionFuture extends Future<IWaldeWSSession, WaldeAdmin> {
  private readonly wsEndpoint: string;
  private readonly tokenProvider: TokenProvider;
  private readonly webSocketClientFactory: IWebSocketClientFactory;
  private readonly chatMessageCallback: ((data: ChatSendData) => void) | undefined;
  private readonly chatStreamCallback: ((data: ChatStreamData) => void) | undefined;
  private readonly chatStreamEndCallback: ((data: ChatStreamEndData) => void) | undefined;
  private readonly chatThinkingCallback: ((data: ChatThinkingData) => void) | undefined;
  private readonly chatMessageCompleteCallback: ((data: ChatMessageCompleteData) => void) | undefined;
  private readonly chatCreatedCallback: ((data: ChatCreatedData) => void) | undefined;
  private readonly chatReadyCallback: ((data: ChatReadyData) => void) | undefined;
  private readonly chatStatusCallback: ((data: ChatStatusData) => void) | undefined;
  private readonly chatAttachmentStatusCallback: ((data: ChatAttachmentStatusData) => void) | undefined;
  private readonly chatCostEstimateCallback: ((data: ChatCostEstimateData) => void) | undefined;
  private readonly chatTerminatedCallback: ((data: ChatTerminatedData) => void) | undefined;
  private readonly chatAbortAckCallback: ((data: ChatAbortAckData) => void) | undefined;
  private readonly taskStartedCallback: ((data: TaskStartedData) => void) | undefined;
  private readonly taskCancelledCallback: ((data: TaskCancelledData) => void) | undefined;
  private readonly taskCompletedCallback: ((data: TaskCompletedData) => void) | undefined;
  private readonly taskFailedCallback: ((data: TaskFailedData) => void) | undefined;
  private readonly briefUpdatedCallback: ((data: BriefUpdatedData) => void) | undefined;
  private readonly briefTodosCallback: ((data: BriefTodosData) => void) | undefined;
  private readonly estimateUpdatedCallback: ((data: EstimateUpdatedData) => void) | undefined;
  private readonly inboxChangedCallback: ((data: InboxChangedData) => void) | undefined;
  private readonly caseUpdatedCallback: ((data: CaseUpdatedData) => void) | undefined;
  private readonly workflowRequestCallback: ((data: ChatWorkflowRequestData) => void) | undefined;
  private readonly callStateCallback: ((data: CallStateData) => void) | undefined;
  private readonly callLineCallback: ((data: CallLineData) => void) | undefined;
  private readonly callEndedCallback: ((data: CallEndedData) => void) | undefined;
  private readonly uiNavCallback: ((data: UiNavData) => void) | undefined;
  private readonly errorCallback: ((data: ErrorData) => void) | undefined;
  private readonly pongCallback: ((data: PongData) => void) | undefined;
  private readonly closeCallback: ((code: number, reason: string) => void) | undefined;

  constructor(config: WebSocketSessionFutureConfig) {
    super({ parent: config.parent });
    this.wsEndpoint = config.wsEndpoint;
    this.tokenProvider = config.tokenProvider;
    this.webSocketClientFactory = config.webSocketClientFactory;
    this.chatMessageCallback = config.chatMessageCallback;
    this.chatStreamCallback = config.chatStreamCallback;
    this.chatStreamEndCallback = config.chatStreamEndCallback;
    this.chatThinkingCallback = config.chatThinkingCallback;
    this.chatMessageCompleteCallback = config.chatMessageCompleteCallback;
    this.chatCreatedCallback = config.chatCreatedCallback;
    this.chatReadyCallback = config.chatReadyCallback;
    this.chatStatusCallback = config.chatStatusCallback;
    this.chatAttachmentStatusCallback = config.chatAttachmentStatusCallback;
    this.chatCostEstimateCallback = config.chatCostEstimateCallback;
    this.chatTerminatedCallback = config.chatTerminatedCallback;
    this.chatAbortAckCallback = config.chatAbortAckCallback;
    this.taskStartedCallback = config.taskStartedCallback;
    this.taskCancelledCallback = config.taskCancelledCallback;
    this.taskCompletedCallback = config.taskCompletedCallback;
    this.taskFailedCallback = config.taskFailedCallback;
    this.briefUpdatedCallback = config.briefUpdatedCallback;
    this.briefTodosCallback = config.briefTodosCallback;
    this.estimateUpdatedCallback = config.estimateUpdatedCallback;
    this.inboxChangedCallback = config.inboxChangedCallback;
    this.caseUpdatedCallback = config.caseUpdatedCallback;
    this.workflowRequestCallback = config.workflowRequestCallback;
    this.callStateCallback = config.callStateCallback;
    this.callLineCallback = config.callLineCallback;
    this.callEndedCallback = config.callEndedCallback;
    this.uiNavCallback = config.uiNavCallback;
    this.errorCallback = config.errorCallback;
    this.pongCallback = config.pongCallback;
    this.closeCallback = config.closeCallback;
  }

  async resolve(): Promise<Result<IWaldeWSSession, string>> {
    const listeners: Partial<{
      'chat.send': IWSOperationListener<ChatSendData, ProtocolV20260411Operations>;
      'chat.stream': IWSOperationListener<ChatStreamData, ProtocolV20260411Operations>;
      'chat.stream_end': IWSOperationListener<ChatStreamEndData, ProtocolV20260411Operations>;
      'chat.thinking': IWSOperationListener<ChatThinkingData, ProtocolV20260411Operations>;
      'chat.message_complete': IWSOperationListener<ChatMessageCompleteData, ProtocolV20260411Operations>;
      'chat.created': IWSOperationListener<ChatCreatedData, ProtocolV20260411Operations>;
      'chat.ready': IWSOperationListener<ChatReadyData, ProtocolV20260411Operations>;
      'chat.status': IWSOperationListener<ChatStatusData, ProtocolV20260411Operations>;
      'chat.attachment_status': IWSOperationListener<ChatAttachmentStatusData, ProtocolV20260411Operations>;
      'chat.cost_estimate': IWSOperationListener<ChatCostEstimateData, ProtocolV20260411Operations>;
      'chat.terminated': IWSOperationListener<ChatTerminatedData, ProtocolV20260411Operations>;
      'chat.abort_ack': IWSOperationListener<ChatAbortAckData, ProtocolV20260411Operations>;
      'task.started': IWSOperationListener<TaskStartedData, ProtocolV20260411Operations>;
      'task.cancelled': IWSOperationListener<TaskCancelledData, ProtocolV20260411Operations>;
      'task.completed': IWSOperationListener<TaskCompletedData, ProtocolV20260411Operations>;
      'task.failed': IWSOperationListener<TaskFailedData, ProtocolV20260411Operations>;
      'brief.updated': IWSOperationListener<BriefUpdatedData, ProtocolV20260411Operations>;
      'brief.todos': IWSOperationListener<BriefTodosData, ProtocolV20260411Operations>;
      'estimate.updated': IWSOperationListener<EstimateUpdatedData, ProtocolV20260411Operations>;
      'inbox.changed': IWSOperationListener<InboxChangedData, ProtocolV20260411Operations>;
      'case.updated': IWSOperationListener<CaseUpdatedData, ProtocolV20260411Operations>;
      'chat.workflow_request': IWSOperationListener<ChatWorkflowRequestData, ProtocolV20260411Operations>;
      'call.state': IWSOperationListener<CallStateData, ProtocolV20260411Operations>;
      'call.line': IWSOperationListener<CallLineData, ProtocolV20260411Operations>;
      'call.ended': IWSOperationListener<CallEndedData, ProtocolV20260411Operations>;
      'ui.nav': IWSOperationListener<UiNavData, ProtocolV20260411Operations>;
      'pong': IWSOperationListener<PongData, ProtocolV20260411Operations>;
      'error': IWSOperationListener<ErrorData, ProtocolV20260411Operations>;
    }> = {};

    // The pong listener resolves the pending ping promise owned by the
    // resolved WaldeWSSession. The session does not exist when the protocol is
    // constructed, so the listener delegates through a ref that is populated
    // once the session is built. Pong frames only arrive after the connection
    // is fully established, so the ref is always set before any pong fires.
    let resolvePendingPong: () => void = () => {};
    listeners['pong'] = new CallbackOperationListener((data: PongData) => {
      resolvePendingPong();
      if (this.pongCallback) {
        this.pongCallback(data);
      }
    });

    if (this.chatMessageCallback) {
      listeners['chat.send'] = new CallbackOperationListener(this.chatMessageCallback);
    }
    if (this.chatStreamCallback) {
      listeners['chat.stream'] = new CallbackOperationListener(this.chatStreamCallback);
    }
    if (this.chatStreamEndCallback) {
      listeners['chat.stream_end'] = new CallbackOperationListener(this.chatStreamEndCallback);
    }
    if (this.chatThinkingCallback) {
      listeners['chat.thinking'] = new CallbackOperationListener(this.chatThinkingCallback);
    }
    if (this.chatMessageCompleteCallback) {
      listeners['chat.message_complete'] = new CallbackOperationListener(this.chatMessageCompleteCallback);
    }
    if (this.chatCreatedCallback) {
      listeners['chat.created'] = new CallbackOperationListener(this.chatCreatedCallback);
    }
    if (this.chatReadyCallback) {
      listeners['chat.ready'] = new CallbackOperationListener(this.chatReadyCallback);
    }
    if (this.chatStatusCallback) {
      listeners['chat.status'] = new CallbackOperationListener(this.chatStatusCallback);
    }
    if (this.chatAttachmentStatusCallback) {
      listeners['chat.attachment_status'] = new CallbackOperationListener(this.chatAttachmentStatusCallback);
    }
    if (this.chatCostEstimateCallback) {
      listeners['chat.cost_estimate'] = new CallbackOperationListener(this.chatCostEstimateCallback);
    }
    if (this.chatTerminatedCallback) {
      listeners['chat.terminated'] = new CallbackOperationListener(this.chatTerminatedCallback);
    }
    if (this.chatAbortAckCallback) {
      listeners['chat.abort_ack'] = new CallbackOperationListener(this.chatAbortAckCallback);
    }
    if (this.taskStartedCallback) {
      listeners['task.started'] = new CallbackOperationListener(this.taskStartedCallback);
    }
    if (this.taskCancelledCallback) {
      listeners['task.cancelled'] = new CallbackOperationListener(this.taskCancelledCallback);
    }
    if (this.taskCompletedCallback) {
      listeners['task.completed'] = new CallbackOperationListener(this.taskCompletedCallback);
    }
    if (this.taskFailedCallback) {
      listeners['task.failed'] = new CallbackOperationListener(this.taskFailedCallback);
    }
    if (this.briefUpdatedCallback) {
      listeners['brief.updated'] = new CallbackOperationListener(this.briefUpdatedCallback);
    }
    if (this.briefTodosCallback) {
      listeners['brief.todos'] = new CallbackOperationListener(this.briefTodosCallback);
    }
    if (this.estimateUpdatedCallback) {
      listeners['estimate.updated'] = new CallbackOperationListener(this.estimateUpdatedCallback);
    }
    if (this.inboxChangedCallback) {
      listeners['inbox.changed'] = new CallbackOperationListener(this.inboxChangedCallback);
    }
    if (this.caseUpdatedCallback) {
      listeners['case.updated'] = new CallbackOperationListener(this.caseUpdatedCallback);
    }
    if (this.workflowRequestCallback) {
      listeners['chat.workflow_request'] = new CallbackOperationListener(this.workflowRequestCallback);
    }
    if (this.callStateCallback) {
      listeners['call.state'] = new CallbackOperationListener(this.callStateCallback);
    }
    if (this.callLineCallback) {
      listeners['call.line'] = new CallbackOperationListener(this.callLineCallback);
    }
    if (this.callEndedCallback) {
      listeners['call.ended'] = new CallbackOperationListener(this.callEndedCallback);
    }
    if (this.uiNavCallback) {
      listeners['ui.nav'] = new CallbackOperationListener(this.uiNavCallback);
    }
    if (this.errorCallback) {
      listeners['error'] = new CallbackOperationListener(this.errorCallback);
    }

    const protocol = new WSProtocolV20260411({ listeners, mode: 'client' });

    const interactor = new WebSocketConnect({
      wsEndpoint: this.wsEndpoint,
      tokenProvider: this.tokenProvider,
      webSocketClientFactory: this.webSocketClientFactory,
      protocolName: WS_PROTOCOL_V20260411_NAME,
    });

    try {
      const client = await interactor.execute();
      const clientSession = new WSClientSession({ client, protocol });

      client.onMessage((raw) => {
        void (async (): Promise<void> => {
          try {
            await protocol.handleMessage(raw, clientSession);
          } catch (error) {
            console.error('Unhandled WebSocket message processing error', error);
          }
        })();
      });

      const waldeSession = new WaldeWSSession({ session: clientSession, client });
      resolvePendingPong = () => waldeSession.resolvePendingPong();

      // Register the late-close callback on the resolved client. This is an
      // independent registration from the connect-timeout close handler inside
      // WebSocketConnect.execute, which is settled and inert by this point.
      if (this.closeCallback) {
        client.onClose(this.closeCallback);
      }

      return ok(waldeSession);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'WebSocket connection failed';
      return err(message);
    }
  }
}
