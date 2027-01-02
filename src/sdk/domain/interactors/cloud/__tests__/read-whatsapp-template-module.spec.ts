import { describe, expect, it } from 'vitest';

import { WaldeWhatsAppTemplate } from '@/sdk/domain/entities/whatsapp-template';
import { readWhatsAppTemplateModule } from '../read-whatsapp-template-module';

const FILE = '/project/dev/cloud/src/templates/order-ready.ts';
const VARIABLES = { name: 'Giulia', order: '4821' };
const IT = 'Ciao {{name}}, il tuo ordine {{order}} è pronto.';

/** The module of a file with the class `OrderReady` and the members given. */
function moduleWith(members: object): { OrderReady: unknown } {
  class OrderReady extends WaldeWhatsAppTemplate {}
  return { OrderReady: Object.assign(OrderReady, { category: WaldeWhatsAppTemplate.UTILITY, variables: VARIABLES, body: { it: IT } }, members) };
}

const DIRECTORY_RULE = 'Walde reads every .ts file directly in dev/cloud/src/templates as a WhatsApp template; put other files in another folder.';
const read = (members: object, filePath = FILE) => readWhatsAppTemplateModule(() => moduleWith(members), filePath);

describe('readWhatsAppTemplateModule', () => {
  it('names the template by its file and keeps the order of its variables and languages', () => {
    expect(read({ category: WaldeWhatsAppTemplate.MARKETING, body: { it: IT, en: 'Hi {{name}}, your order {{order}} is ready.' } })).toEqual({
      name: 'order-ready',
      category: 'MARKETING',
      variables: [{ name: 'name', example: 'Giulia' }, { name: 'order', example: '4821' }],
      bodies: [{ language: 'it', body: IT }, { language: 'en', body: 'Hi {{name}}, your order {{order}} is ready.' }],
    });
  });

  it('reads a template without variables, and one that uses a variable twice', () => {
    expect(read({ variables: {}, body: { it: 'Siamo aperti.' } }).variables).toEqual([]);
    expect(() => read({ variables: { name: 'Giulia' }, body: { it: 'Ciao {{name}}, sei {{name}}?' } })).not.toThrow();
  });

  it.each<[string, object, string]>([
    ['another category', { category: 'AUTHENTICATION' }, 'has the category "AUTHENTICATION"; it must be UTILITY or MARKETING.'],
    ['no category', { category: undefined }, 'has the category "undefined"'],
    ['no variables', { variables: undefined }, 'must declare "static readonly variables" as an object of texts'],
    ['an example that is a number', { variables: { name: 'Giulia', order: 4821 } }, 'must declare "static readonly variables" as an object of texts'],
    ['a name with a dash', { variables: { 'first-name': 'Giulia' } }, 'has the variable "first-name"; a name starts with a letter'],
    ['an empty example', { variables: { ...VARIABLES, name: ' ' } }, 'needs an example for the variable "name"'],
    ['an example of two lines', { variables: { ...VARIABLES, name: 'a\nb' } }, 'needs an example for the variable "name"'],
    ['no texts', { body: 'Ciao' }, 'must declare "static readonly body" as an object of texts'],
    ['no language', { body: {} }, 'has no text; it needs one in at least one language.'],
    ['a code that Meta does not have', { body: { it_IT: IT } }, 'has a text in the language "it_IT", which is not one of Meta\'s codes'],
    ['an empty text', { body: { it: ' ' } }, 'has a text in "it" that is empty.'],
    ['a text that is too long', { body: { it: `${IT}${'x'.repeat(1024)}` } }, `has a text in "it" that has ${IT.length + 1024} characters; Meta accepts at most 1024.`],
    ['an unknown variable', { body: { it: `${IT} {{city}}.` } }, 'uses {{city}}, which is not one of its variables.'],
    ['a variable with spaces', { body: { it: 'Ciao {{ name }}, ordine {{order}} pronto.' } }, 'uses {{ name }}, which is not one of its variables.'],
    ['an open brace', { body: { it: `${IT} {{name.` } }, 'has braces that enclose no variable'],
    ['a variable that one text leaves out', { body: { it: IT, en: 'Hi {{name}}, your order is ready.' } }, 'has a text in "en" that does not use the variable "order"'],
    ['a variable at the start', { body: { it: '{{name}}, ordine {{order}} pronto.' } }, 'starts or ends with a variable'],
    ['a variable at the end', { body: { it: 'Ciao {{name}}, è pronto {{order}} ' } }, 'starts or ends with a variable'],
  ])('refuses %s, naming the file and the class', (_label, members, problem) => {
    expect(() => read(members)).toThrow(problem);
    expect(() => read(members)).toThrow('dev/cloud/src/templates/order-ready.ts: The template "OrderReady" ');
  });

  it('refuses a file without a template, one whose class has another name, and one that does not load', () => {
    expect(() => readWhatsAppTemplateModule(() => ({ helper: () => '' }), FILE)).toThrow(
      `dev/cloud/src/templates/order-ready.ts: The file exports no class that extends WaldeWhatsAppTemplate. ${DIRECTORY_RULE}`,
    );
    expect(() => readWhatsAppTemplateModule(() => ({ helper: () => '' }), FILE.replace('order-ready', 'emailLayout'))).toThrow(
      `dev/cloud/src/templates/emailLayout.ts: The file name must have 1 to 60 lowercase letters, digits, or inner dashes. ${DIRECTORY_RULE}`,
    );
    expect(() => read({}, FILE.replace('order-ready', 'ready'))).toThrow('For "ready.ts" the class must be named "Ready"; found "OrderReady".');
    class Order2 extends WaldeWhatsAppTemplate {}
    expect(() => readWhatsAppTemplateModule(() => ({ Order2 }), FILE.replace('order-ready', 'order-2'))).toThrow(
      'dev/cloud/src/templates/order-2.ts: The template name "order-2" cannot be read back from the class name "Order2". Start each part between dashes with a letter.',
    );
    expect(() => readWhatsAppTemplateModule(() => { throw new Error('Not today.'); }, FILE)).toThrow('The file cannot be loaded: Not today.');
  });
});
