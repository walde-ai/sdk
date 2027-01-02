import type { ReconnectVoiceCallInput, StartedVoiceCall, StartVoiceCallInput, VoiceCallDetail, VoiceCallPreparation } from '@/sdk/domain/entities/voice-call';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { isWaldeCallErrorReason, WaldeCallError } from '@/sdk/domain/errors/walde-call-error';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { VoiceCallsRepository } from '@/sdk/domain/ports/out/voice-calls-repository';

import { isMissingDeployStatusRoute } from './writer-api-cloud-api-deploy-status-repo';

export const CALLS_UNSUPPORTED_MESSAGE = 'This platform version has no voice calls.';

const CALLS_PATH = '/v1/calls';
const CODE_PATTERN = /^calls\/([a-z0-9-]+)$/;

/**
 * {@link VoiceCallsRepository} over the Walde API. A refusal with a known
 * `calls/<reason>` becomes a `WaldeCallError`, a platform without the routes a
 * `WaldeConfigurationError`, and every other failure stays as it is.
 */
export class HttpVoiceCallsRepository implements VoiceCallsRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async prepare(): Promise<VoiceCallPreparation> {
    return await this.request(() => this.backend.post<VoiceCallPreparation>(`${CALLS_PATH}/preparations`, {}));
  }

  async start({ sdpOffer, target }: StartVoiceCallInput): Promise<StartedVoiceCall> {
    return await this.request(() => this.backend.post<StartedVoiceCall>(CALLS_PATH, { target, sdpOffer }));
  }

  async get(callId: string): Promise<VoiceCallDetail> {
    return await this.request(() => this.backend.get<VoiceCallDetail>(pathOf(callId)));
  }

  async reconnect({ callId, sdpOffer }: ReconnectVoiceCallInput): Promise<{ readonly sdpAnswer: string }> {
    return await this.request(() => this.backend.post<{ readonly sdpAnswer: string }>(`${pathOf(callId)}/reconnections`, { sdpOffer }));
  }

  async hangUp(callId: string): Promise<void> {
    await this.request(() => this.backend.delete<unknown>(pathOf(callId)));
  }

  private async request<T>(send: () => Promise<T>): Promise<T> {
    try {
      return await send();
    } catch (error) {
      throw toCallFailure(error);
    }
  }
}

function pathOf(callId: string): string {
  return `${CALLS_PATH}/${encodeURIComponent(callId)}`;
}

function toCallFailure(error: unknown): unknown {
  if (isMissingDeployStatusRoute(error)) {
    return new WaldeConfigurationError(CALLS_UNSUPPORTED_MESSAGE);
  }
  const details = (error as { readonly details?: Readonly<Record<string, unknown>> } | null)?.details;
  const metadata = (details?.response as { readonly metadata?: { readonly error?: unknown; readonly callId?: unknown } } | null | undefined)?.metadata;
  const reason = typeof metadata?.error === 'string' ? CODE_PATTERN.exec(metadata.error)?.[1] : undefined;
  if (reason === undefined || !isWaldeCallErrorReason(reason)) {
    return error;
  }
  return new WaldeCallError(reason, {
    code: metadata!.error,
    statusCode: details!.statusCode,
    ...(metadata!.callId === undefined ? {} : { callId: metadata!.callId }),
    ...(details!.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: details!.retryAfterSeconds }),
  });
}
