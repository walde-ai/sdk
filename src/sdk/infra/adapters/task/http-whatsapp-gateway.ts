import { WaldeConfigurationError, WaldeSystemError, WaldeWhatsAppAccessError, WaldeWhatsAppError, isWaldeWhatsAppErrorReason } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  IWhatsAppGateway,
  SentWhatsAppMessage,
  WhatsAppInvocation,
  WhatsAppMediaAddress,
  WhatsAppMediaFile,
  WhatsAppReadMark,
  WhatsAppSend,
} from '@/sdk/domain/ports/out/whatsapp-gateway';

import { CallTime } from './call-time';
import type { TaskCallLimits, WaldeReply } from './post-to-walde';
import { TaskCalls, type TaskCallsDependencies } from './task-calls';

/** The version of the request. The platform keeps reading every version that a published SDK writes. */
export const WHATSAPP_EGRESS_API_VERSION = '2026-12-23';

const PATH = '/v1/task/whatsapp/operations';

/** The platform waits ten seconds for Meta, so its answer still comes in time. */
export const WHATSAPP_CALL_LIMITS: TaskCallLimits = Object.freeze({ requestMs: 15_000, operationMs: 25_000 });

/**
 * The platform copies the file from Meta first. A large one takes longer than
 * the gateway of AWS waits, and the next request then finds the copy.
 */
export const WHATSAPP_MEDIA_LIMITS: TaskCallLimits = Object.freeze({ requestMs: 30_000, operationMs: 75_000 });

const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const TOO_MANY_REQUESTS = 429;
const PAUSE_OF_THE_GATEWAY_SECONDS = 60;

/** Another attempt at the same message is still going on. No task sees this reason. */
const IN_PROGRESS = 'in-progress';

type Operation =
  | { readonly operation: 'send'; readonly sendKey: string; readonly payload: object }
  | { readonly operation: 'mark-read' | 'fetch-media'; readonly payload: object };

/** The WhatsApp numbers of the stage over HTTP, for one operation of a handler. */
export class HttpWhatsAppGateway implements IWhatsAppGateway {
  constructor(private readonly dependencies: TaskCallsDependencies, private readonly invocation: WhatsAppInvocation) {}

  async send({ number, to, content, sendKey }: WhatsAppSend): Promise<SentWhatsAppMessage> {
    const { messageId } = membersOf(await this.call(number, { operation: 'send', sendKey, payload: { to, ...content } }, WHATSAPP_CALL_LIMITS));
    if (typeof messageId !== 'string') {
      throw new WaldeSystemError('WhatsApp accepted the message, but Walde did not say under which id.', undefined);
    }
    return { messageId };
  }

  async markRead({ number, messageId, typing }: WhatsAppReadMark): Promise<void> {
    await this.call(number, { operation: 'mark-read', payload: { messageId, typing } }, WHATSAPP_CALL_LIMITS);
  }

  async fetchMedia({ number, mediaId }: WhatsAppMediaAddress): Promise<WhatsAppMediaFile> {
    const { url, mimeType } = membersOf(await this.call(number, { operation: 'fetch-media', payload: { mediaId } }, WHATSAPP_MEDIA_LIMITS));
    if (typeof url !== 'string' || typeof mimeType !== 'string') {
      throw new WaldeSystemError('Walde did not say where the file is.', undefined);
    }
    return { bytes: await this.bytesAt(url), mimeType };
  }

  /** The address is a credential, so no error repeats it. */
  private async bytesAt(url: string): Promise<Uint8Array> {
    const { signal } = this.invocation;
    let why = 'the storage did not answer';
    try {
      const response = await this.dependencies.fetchImpl(url, { signal });
      if (response.ok) {
        return new Uint8Array(await response.arrayBuffer());
      }
      why = `the storage answered ${response.status}`;
    } catch {
      why = signal.aborted ? 'the time of the task was over' : why;
    }
    throw new WaldeSystemError(`The file could not be downloaded: ${why}.`, undefined);
  }

  private async call(number: string, operation: Operation, limits: TaskCallLimits): Promise<unknown> {
    const { now } = this.dependencies;
    const calls = new TaskCalls({ ...this.dependencies, limits }, new CallTime({ totalMs: limits.operationMs, now }));
    return await calls.payloadOf({
      path: PATH,
      headers: { 'Walde-Task': this.invocation.task },
      body: { apiVersion: WHATSAPP_EGRESS_API_VERSION, number, ...operation },
      // A send has a key, and the others change nothing the second time.
      isRepeated: true,
      isBusy: (failure) => failure.details?.reason === IN_PROGRESS,
      failureOf: (reply) => failureOf(operation.operation, reply),
    });
  }
}

function failureOf(operation: Operation['operation'], reply: WaldeReply): WaldeError {
  if (reply.kind === 'unanswered') {
    const outcome = operation === 'send' ? ' Whether the message was sent is unknown.' : '';
    return new WaldeSystemError(`Walde did not confirm the operation "${operation}" on WhatsApp: ${reply.why}.${outcome}`, undefined, { operation });
  }
  const { status, body } = reply;
  const details = { operation, status };
  const { reason, message, retryAfterSeconds } = membersOf(body.error);
  if (typeof reason === 'string' && typeof message === 'string') {
    if (isWaldeWhatsAppErrorReason(reason)) {
      return new WaldeWhatsAppError(reason, message, { ...details, retryAfterSeconds });
    }
    // The task learns the end of the other attempt when it runs again, under the same key.
    return new WaldeSystemError(message, undefined, { ...details, reason });
  }
  if (status === UNAUTHORIZED) {
    return new WaldeConfigurationError('This task could not be identified. Push the site again.', details);
  }
  if (status === FORBIDDEN && typeof body.message === 'string') {
    return new WaldeWhatsAppAccessError(body.message.replace(/^whatsapp\/[a-z-]+: /, ''), details);
  }
  if (status === TOO_MANY_REQUESTS) {
    // The gateway before the platform, which counts the calls of all sites together.
    return new WaldeWhatsAppError('rate-limited', 'Walde has too many WhatsApp calls at the moment.', { ...details, retryAfterSeconds: PAUSE_OF_THE_GATEWAY_SECONDS });
  }
  return new WaldeSystemError(`Walde answered ${status} to the operation "${operation}" on WhatsApp.`, undefined, details);
}

function membersOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}
