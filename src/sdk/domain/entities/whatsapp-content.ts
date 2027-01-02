import { WaldeWhatsAppError } from '@/sdk/domain/errors/walde-whatsapp-error';

/** Meta's limits, in characters. The platform checks the same ones (`packages/api/src/domain/entities/whatsapp-connector/whatsapp-content.ts`). */
export const WHATSAPP_CONTENT_LIMITS = Object.freeze({
  text: 4_096,
  buttonsBody: 1_024,
  caption: 1_024,
  buttons: 3,
  buttonId: 256,
  buttonTitle: 20,
  fileName: 240,
  url: 2_048,
  templateValue: 1_024,
});

/** Meta refuses a value with a new line, a tab, or more than four spaces in a row. */
const NOT_IN_A_VARIABLE = /[\r\n\t]| {5}/;

/** A button under a message. Its `id` comes back when the customer presses it. */
export interface WaldeWhatsAppReplyButton {
  readonly id: string;
  /** At most 20 characters. */
  readonly title: string;
}

export interface WaldeWhatsAppButtonsParams {
  /** The text over the buttons, at most 1,024 characters. */
  readonly body: string;
  /** One to three. */
  readonly buttons: readonly WaldeWhatsAppReplyButton[];
}

export interface WaldeWhatsAppImageParams {
  /** An address that starts with `https://`. Meta fetches the image from it. */
  readonly url: string;
  readonly caption?: string;
}

export interface WaldeWhatsAppDocumentParams {
  /** An address that starts with `https://`. Meta fetches the document from it. */
  readonly url: string;
  /** The name that the customer sees. */
  readonly fileName: string;
  readonly caption?: string;
}

/** What a task sends, as the platform is told. */
export type WhatsAppContent =
  | { readonly kind: 'text'; readonly body: string }
  | { readonly kind: 'buttons'; readonly body: string; readonly buttons: readonly WaldeWhatsAppReplyButton[] }
  | { readonly kind: 'image'; readonly url: string; readonly caption: string }
  | { readonly kind: 'document'; readonly url: string; readonly fileName: string; readonly caption: string }
  /** `name` is the one of the template's file. */
  | { readonly kind: 'template'; readonly name: string; readonly language: string; readonly variables: Readonly<Record<string, string>> };

interface Checked {
  /** How the developer wrote it, such as `text()`. */
  readonly of: string;
  readonly name: string;
  readonly value: unknown;
  readonly max: number;
}

/**
 * Refuses what Meta would refuse, before any request, so that `walde dev`
 * refuses it too.
 *
 * @throws WaldeWhatsAppError `invalid-message`
 */
export function checkWhatsAppContent(content: WhatsAppContent): void {
  if (content.kind === 'text') {
    checkFilled({ of: 'text()', name: 'the text', value: content.body, max: WHATSAPP_CONTENT_LIMITS.text });
  } else if (content.kind === 'buttons') {
    checkFilled({ of: 'buttons()', name: 'body', value: content.body, max: WHATSAPP_CONTENT_LIMITS.buttonsBody });
    checkButtons(content.buttons);
  } else if (content.kind === 'template') {
    checkVariables(content.variables);
  } else {
    checkAddress(content.kind, content.url);
    checkText({ of: `${content.kind}()`, name: 'caption', value: content.caption, max: WHATSAPP_CONTENT_LIMITS.caption });
    if (content.kind === 'document') {
      checkFilled({ of: 'document()', name: 'fileName', value: content.fileName, max: WHATSAPP_CONTENT_LIMITS.fileName });
    }
  }
}

function checkButtons(buttons: unknown): void {
  const { buttons: max, buttonId, buttonTitle } = WHATSAPP_CONTENT_LIMITS;
  if (!Array.isArray(buttons) || buttons.length === 0 || buttons.length > max) {
    throw invalid(`buttons() takes 1 to ${max} buttons.`);
  }
  const given = (buttons as readonly (WaldeWhatsAppReplyButton | null | undefined)[]).map((button) => ({ id: button?.id, title: button?.title }));
  for (const { id, title } of given) {
    checkFilled({ of: 'buttons()', name: 'the id of a button', value: id, max: buttonId });
    checkFilled({ of: 'buttons()', name: 'the title of a button', value: title, max: buttonTitle });
  }
  for (const member of ['id', 'title'] as const) {
    if (new Set(given.map((button) => button[member])).size < given.length) {
      throw invalid(`buttons() has two buttons with the same ${member}.`);
    }
  }
}

function checkVariables(variables: Readonly<Record<string, unknown>>): void {
  for (const [name, value] of Object.entries(variables)) {
    checkFilled({ of: 'template()', name: `the variable "${name}"`, value, max: WHATSAPP_CONTENT_LIMITS.templateValue });
    if (NOT_IN_A_VARIABLE.test(value as string)) {
      throw invalid(`template(): the variable "${name}" has a new line, a tab, or more than four spaces in a row, which Meta does not take.`);
    }
  }
}

function checkAddress(kind: 'image' | 'document', url: unknown): void {
  checkFilled({ of: `${kind}()`, name: 'url', value: url, max: WHATSAPP_CONTENT_LIMITS.url });
  if (!URL.canParse(url as string) || new URL(url as string).protocol !== 'https:') {
    throw invalid(`${kind}() needs a url that starts with https://, because Meta fetches the file from it.`);
  }
}

function checkFilled(checked: Checked): void {
  checkText(checked);
  if ((checked.value as string).trim() === '') {
    throw invalid(`${checked.of}: ${checked.name} is empty.`);
  }
}

function checkText({ of, name, value, max }: Checked): void {
  if (typeof value !== 'string') {
    throw invalid(`${of}: ${name} must be a string.`);
  }
  // Meta counts characters as a person does, and a pair of UTF-16 units is one of them.
  if ([...value].length > max) {
    throw invalid(`${of}: ${name} has more than ${max} characters.`);
  }
}

function invalid(message: string): WaldeWhatsAppError {
  return new WaldeWhatsAppError('invalid-message', message);
}
