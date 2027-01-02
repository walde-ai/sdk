import { WaldeWhatsAppError } from '@/sdk/domain/errors/walde-whatsapp-error';

import { pascalToKebab } from './resource-names';
import type { WhatsAppContent } from './whatsapp-content';
import { isWaldeWhatsAppTemplateClass, type WaldeWhatsAppTemplateClass } from './whatsapp-template';

export interface WaldeWhatsAppTemplateParams<TTemplate extends WaldeWhatsAppTemplateClass> {
  /** One of the languages of the template's texts. */
  readonly language: Extract<keyof TTemplate['body'], string>;
  /** A value for each variable of the template: one line of at most 1,024 characters. */
  readonly variables: { readonly [name in keyof TTemplate['variables']]: string };
}

/**
 * What the platform is told to send for a template. The compiler checks the
 * same of a call that it sees.
 *
 * @throws WaldeWhatsAppError `invalid-message`
 */
export function whatsappTemplateContentOf<TTemplate extends WaldeWhatsAppTemplateClass>(
  template: TTemplate,
  { language, variables }: WaldeWhatsAppTemplateParams<TTemplate>,
): Extract<WhatsAppContent, { kind: 'template' }> {
  if (!isWaldeWhatsAppTemplateClass(template)) {
    throw invalid('template() needs the class of a template, which extends WaldeWhatsAppTemplate.');
  }
  const { name, body } = template;
  if (!Object.hasOwn(body, language)) {
    throw invalid(`template(): "${name}" has no text in "${language}", only in ${listOf(Object.keys(body))}.`);
  }
  const declared = Object.keys(template.variables);
  const given = Object.keys(variables);
  const missing = declared.find((variable) => !given.includes(variable));
  if (missing !== undefined) {
    throw invalid(`template(): "${name}" needs a value for the variable "${missing}".`);
  }
  const unknown = given.find((variable) => !declared.includes(variable));
  if (unknown !== undefined) {
    throw invalid(`template(): "${name}" has no variable "${unknown}"${declared.length === 0 ? '' : `, only ${listOf(declared)}`}.`);
  }
  // In the order of the class, so that a repeat of the send is the same send however its code wrote them.
  return { kind: 'template', name: pascalToKebab(name), language, variables: Object.fromEntries(declared.map((variable) => [variable, (variables as Record<string, string>)[variable]!])) };
}

function listOf(names: readonly string[]): string {
  return names.map((name) => `"${name}"`).join(', ');
}

function invalid(message: string): WaldeWhatsAppError {
  return new WaldeWhatsAppError('invalid-message', message);
}
