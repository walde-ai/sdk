import type { WhatsAppTemplateCategory } from './whatsapp-template-rules';

/**
 * A message that a business may send on WhatsApp when the customer has not
 * written in the last 24 hours. Meta approves its text first. A project
 * declares one per file in `dev/cloud/src/templates`, and the file names it:
 *
 * ```ts
 * export class OrderReady extends WaldeWhatsAppTemplate {
 *   static readonly category = WaldeWhatsAppTemplate.UTILITY;
 *   static readonly variables = { name: 'Giulia', order: '4821' };
 *   static readonly body = {
 *     it: 'Ciao {{name}}, il tuo ordine {{order}} è pronto.',
 *     en: 'Hi {{name}}, your order {{order}} is ready.',
 *   };
 * }
 * ```
 */
export abstract class WaldeWhatsAppTemplate {
  /** For what the customer asked for: an order, a booking, an invoice. */
  static readonly UTILITY = 'UTILITY';
  /** For everything that promotes. */
  static readonly MARKETING = 'MARKETING';
}

/** The class of a template, with what it declares. */
export interface WaldeWhatsAppTemplateClass {
  readonly name: string;
  readonly prototype: WaldeWhatsAppTemplate;
  readonly category: WhatsAppTemplateCategory;
  /** Each variable of the texts with an example, which Meta's reviewers read. */
  readonly variables: Readonly<Record<string, string>>;
  /** One text per language, by Meta's code of the language. */
  readonly body: Readonly<Record<string, string>>;
}

/** Whether a value is a class that extends `WaldeWhatsAppTemplate`; what it declares is still to be read. */
export function isWaldeWhatsAppTemplateClass(value: unknown): value is WaldeWhatsAppTemplateClass {
  return typeof value === 'function' && value.prototype instanceof WaldeWhatsAppTemplate;
}
