import type { WhatsAppConnectInput, WhatsAppNumber, WhatsAppSignup, WhatsAppStage, WhatsAppTemplateReview, WhatsAppUseInput } from '@/sdk/domain/entities/whatsapp';

/** The numbers of a tenant and the stages that use them (spec issues/2026-12-23-whatsapp-connector, spec-01). */
export interface WhatsAppRepository {
  getSignup(): Promise<WhatsAppSignup>;
  listNumbers(): Promise<WhatsAppNumber[]>;
  connect(input: WhatsAppConnectInput): Promise<WhatsAppNumber>;
  /** Registers a number again with its PIN; the empty PIN when its owner turned it off at Meta. */
  register(input: { readonly numberId: string; readonly pin: string }): Promise<WhatsAppNumber>;
  getPin(input: { readonly numberId: string }): Promise<string>;
  disconnect(input: { readonly numberId: string }): Promise<void>;
  listTemplates(input: { readonly numberId: string }): Promise<WhatsAppTemplateReview[]>;
  listStages(input: { readonly projectId: string }): Promise<WhatsAppStage[]>;
  use(input: WhatsAppUseInput & { readonly projectId: string; readonly stage: string }): Promise<WhatsAppStage>;
  release(input: { readonly projectId: string; readonly stage: string; readonly identifier: string }): Promise<void>;
}
