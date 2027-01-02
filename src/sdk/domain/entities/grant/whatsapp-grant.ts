import { WaldeGrant } from './walde-grant';
import type { WaldeGrantKind } from './grant-kinds';

/** The grant kind string for the WhatsApp numbers of a stage. The platform has the same names (`packages/api/src/domain/entities/whatsapp-connector/whatsapp-grant.ts`). */
export const WHATSAPP_GRANT_KIND_NAME = 'whatsapp' as const;

/** The name of the one resource of the kind: a grant covers every number of the stage. */
export const WHATSAPP_GRANT_RESOURCE_NAME = 'default' as const;

/** `send` covers messages, read marks and the files that customers sent. */
export type WaldeWhatsAppCapability = 'send';

export const WHATSAPP_CAPABILITIES: readonly WaldeWhatsAppCapability[] = Object.freeze(['send']);

/** What a grant of this kind is over: the WhatsApp numbers that the stage uses. */
export abstract class WaldeWhatsAppNumbers {}

/** A frozen grant over the WhatsApp numbers of the stage, built through `WaldeWhatsApp.grant()`. */
export class WaldeWhatsAppGrant<TCapability extends WaldeWhatsAppCapability> extends WaldeGrant<typeof WHATSAPP_GRANT_KIND_NAME, typeof WaldeWhatsAppNumbers, TCapability> {
  constructor(capabilities: readonly TCapability[]) {
    super(WHATSAPP_GRANT_KIND_NAME, WaldeWhatsAppNumbers, [...new Set(capabilities)]);
    Object.freeze(this);
  }

  /** Sends messages, shows customers that theirs were read, and downloads the files they sent. */
  send(): WaldeWhatsAppGrant<TCapability | 'send'> {
    return new WaldeWhatsAppGrant<TCapability | 'send'>([...this.capabilities, 'send']);
  }
}

/** Registry entry for the `whatsapp` grant kind. */
export const WHATSAPP_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: WHATSAPP_GRANT_KIND_NAME,
  capabilities: WHATSAPP_CAPABILITIES,
  isResource: (value: unknown): boolean => value === WaldeWhatsAppNumbers,
  resourceName: (): string => WHATSAPP_GRANT_RESOURCE_NAME,
  noun: 'WhatsApp numbers',
  grantedBy: 'WaldeWhatsApp',
});
