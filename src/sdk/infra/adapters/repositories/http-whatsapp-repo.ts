import type { WhatsAppConnectInput, WhatsAppNumber, WhatsAppSignup, WhatsAppStage, WhatsAppTemplateReview, WhatsAppUseInput } from '@/sdk/domain/entities/whatsapp';
import { WaldeConfigurationError, WaldeWhatsAppError, isWaldeWhatsAppErrorReason } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { WhatsAppRepository } from '@/sdk/domain/ports/out/whatsapp-repository';

import { readIntegrationRefusal } from './integration-refusal';
import { isMissingDeployStatusRoute } from './writer-api-cloud-api-deploy-status-repo';

/** The message of a WhatsApp call on a platform without the routes. */
export const WHATSAPP_UNSUPPORTED_MESSAGE = 'This platform version has no WhatsApp numbers.';

const NUMBERS_PATH = '/v1/whatsapp/numbers';

/**
 * {@link WhatsAppRepository} over the Walde API (spec
 * issues/2026-12-23-whatsapp-connector, spec-01). A refusal with a known
 * `whatsapp/<reason>` becomes a `WaldeWhatsAppError`, a platform without the
 * routes a `WaldeConfigurationError`, and every other failure stays as it is.
 */
export class HttpWhatsAppRepository implements WhatsAppRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async getSignup(): Promise<WhatsAppSignup> {
    return await this.call(() => this.backend.get<WhatsAppSignup>('/v1/whatsapp/signup'));
  }

  async listNumbers(): Promise<WhatsAppNumber[]> {
    return (await this.call(() => this.backend.get<{ numbers: WhatsAppNumber[] }>(NUMBERS_PATH))).numbers;
  }

  async connect({ code, messagingAccountId, phoneNumberId }: WhatsAppConnectInput): Promise<WhatsAppNumber> {
    return (await this.call(() => this.backend.post<{ number: WhatsAppNumber }>(NUMBERS_PATH, { code, messagingAccountId, phoneNumberId }))).number;
  }

  async register({ numberId, pin }: { readonly numberId: string; readonly pin: string }): Promise<WhatsAppNumber> {
    return (await this.call(() => this.backend.post<{ number: WhatsAppNumber }>(`${this.numberPath(numberId)}/registration`, { pin }))).number;
  }

  async getPin({ numberId }: { readonly numberId: string }): Promise<string> {
    return (await this.call(() => this.backend.get<{ pin: string }>(`${this.numberPath(numberId)}/pin`))).pin;
  }

  async disconnect({ numberId }: { readonly numberId: string }): Promise<void> {
    await this.call(() => this.backend.delete<unknown>(this.numberPath(numberId)));
  }

  async listTemplates({ numberId }: { readonly numberId: string }): Promise<WhatsAppTemplateReview[]> {
    return (await this.call(() => this.backend.get<{ templates: WhatsAppTemplateReview[] }>(`${this.numberPath(numberId)}/templates`))).templates;
  }

  async listStages({ projectId }: { readonly projectId: string }): Promise<WhatsAppStage[]> {
    return (await this.call(() => this.backend.get<{ stages: WhatsAppStage[] }>(`/v1/projects/${encodeURIComponent(projectId)}/whatsapp`))).stages;
  }

  async use({ numberId, move, ...assignment }: WhatsAppUseInput & { readonly projectId: string; readonly stage: string }): Promise<WhatsAppStage> {
    return (await this.call(() => this.backend.put<{ stage: WhatsAppStage }>(this.assignmentPath(assignment), { numberId, move }))).stage;
  }

  async release(assignment: { readonly projectId: string; readonly stage: string; readonly identifier: string }): Promise<void> {
    await this.call(() => this.backend.delete<unknown>(this.assignmentPath(assignment)));
  }

  private numberPath(numberId: string): string {
    return `${NUMBERS_PATH}/${encodeURIComponent(numberId)}`;
  }

  private assignmentPath({ projectId, stage, identifier }: { readonly projectId: string; readonly stage: string; readonly identifier: string }): string {
    return `/v1/projects/${encodeURIComponent(projectId)}/stages/${encodeURIComponent(stage)}/whatsapp/${encodeURIComponent(identifier)}`;
  }

  private async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      if (isMissingDeployStatusRoute(error)) throw new WaldeConfigurationError(WHATSAPP_UNSUPPORTED_MESSAGE);
      const refusal = readIntegrationRefusal(error, 'whatsapp');
      if (refusal === null || !isWaldeWhatsAppErrorReason(refusal.reason)) throw error;
      throw new WaldeWhatsAppError(refusal.reason, refusal.message, { ...refusal.details });
    }
  }
}
