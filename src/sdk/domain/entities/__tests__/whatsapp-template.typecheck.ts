/**
 * Compile-time pins of a WhatsApp template: its class carries the names of
 * its variables and its languages, which a send will be checked against.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import type { WaldeWhatsAppTemplateClass } from '../../../../browser';
import { WaldeWhatsAppTemplate } from '../../../../browser';

export class OrderReady extends WaldeWhatsAppTemplate {
  static readonly category = WaldeWhatsAppTemplate.UTILITY;
  static readonly variables = { name: 'Giulia', order: '4821' };
  static readonly body = { it: 'Ciao {{name}}, il tuo ordine {{order}} è pronto.' };
}

export const orderReady: WaldeWhatsAppTemplateClass = OrderReady;
export const variable: keyof typeof OrderReady.variables = 'order';
// @ts-expect-error the template has no text in this language
export const language: keyof typeof OrderReady.body = 'en';

export class Untranslated extends WaldeWhatsAppTemplate {
  static readonly category = WaldeWhatsAppTemplate.UTILITY;
  static readonly variables = {};
}
// @ts-expect-error a template needs its texts
export const untranslated: WaldeWhatsAppTemplateClass = Untranslated;
