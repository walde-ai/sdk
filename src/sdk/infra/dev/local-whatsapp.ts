import type { WhatsAppContent } from '@/sdk/domain/entities/whatsapp-content';
import type { WaldeWhatsAppCustomerMessage, WaldeWhatsAppMedia, WaldeWhatsAppNumberRef } from '@/sdk/domain/entities/whatsapp-events';
import { WaldeValidationError, WaldeWhatsAppError } from '@/sdk/domain/errors';
import type { CloudWhatsAppTemplateDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { LocalWhatsAppFile, LocalWhatsAppMessage } from '@/sdk/domain/ports/out/local-whatsapp-client';
import type {
  IWhatsAppGateway,
  IWhatsAppGatewayFactory,
  SentWhatsAppMessage,
  WhatsAppMediaAddress,
  WhatsAppMediaFile,
  WhatsAppReadMark,
  WhatsAppSend,
} from '@/sdk/domain/ports/out/whatsapp-gateway';
import { printableText } from '@/sdk/infra/dev/workflows/printable-text';

/** As the platform reads them (`packages/api/src/domain/entities/whatsapp-connector/WhatsAppStageAssignment.ts`). */
const IDENTIFIER = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
/** E.164 has at most fifteen digits. */
const PHONE_NUMBER = /^\+[1-9]\d{6,14}$/;
const DEFAULT_NUMBER = 'default';
/** The phone number of every number of a local run, which exists nowhere. */
const LOCAL_PHONE_NUMBER = '+390000000000';
const WINDOW_MS = 24 * 60 * 60 * 1_000;

/** What WhatsApp records with its microphone. Another sound is a file that somebody sent. */
const VOICE_NOTE_TYPES: readonly string[] = ['audio/ogg', 'audio/opus'];

export interface LocalWhatsAppDependencies {
  readonly now: () => Date;
  readonly newId: () => string;
  readonly print: (line: string) => void;
}

/** Somebody who wrote to a number of this run. */
interface LocalCustomer {
  readonly phoneNumber: string;
  readonly wroteAtMs: number;
}

/**
 * WhatsApp under `walde dev`. Nothing reaches Meta: a message comes from
 * `walde whatsapp receive`, and an answer is a line of the terminal. It
 * refuses what the platform would refuse, so that the code of a task meets a
 * closed window or an unknown customer here first. It accepts every valid
 * identifier, because it does not know the numbers of the stage, and forgets
 * its customers and their files when it stops. Every template of the project
 * counts as approved, because only Meta knows better.
 */
export class LocalWhatsApp implements IWhatsAppGatewayFactory, IWhatsAppGateway {
  /** Of the project, once its start has read them. */
  templates: readonly CloudWhatsAppTemplateDescriptor[] = [];
  /** By number and customer id. */
  private readonly customers = new Map<string, LocalCustomer>();
  /** By number and media id. */
  private readonly files = new Map<string, WhatsAppMediaFile>();

  constructor(private readonly dependencies: LocalWhatsAppDependencies) {}

  create(): IWhatsAppGateway {
    return this;
  }

  /**
   * The payload that the subscribed tasks get for the message.
   *
   * @throws WaldeValidationError
   */
  receive({ from, to, text, buttonId, file }: LocalWhatsAppMessage): WaldeWhatsAppCustomerMessage {
    if (!PHONE_NUMBER.test(from)) {
      throw new WaldeValidationError(`"${from}" is not a phone number with its country code, such as +393335550123.`);
    }
    if (!IDENTIFIER.test(to)) {
      throw new WaldeValidationError(`"${to}" is not the identifier of a number: use lowercase letters, digits and dashes.`);
    }
    if (buttonId !== null && file !== null) {
      throw new WaldeValidationError('A message is a button or a file, not both.');
    }
    if (text === '' && buttonId === null && file === null) {
      throw new WaldeValidationError('The message is empty: give a text, a button or a file.');
    }
    const number: WaldeWhatsAppNumberRef = { identifier: to, phoneNumber: LOCAL_PHONE_NUMBER };
    const now = this.dependencies.now();
    const customer = { id: customerIdOf(from), phoneNumber: from, name: '' };
    this.customers.set(keyOf(to, customer.id), { phoneNumber: from, wroteAtMs: now.getTime() });
    const common = { messageId: this.newMessageId(), sentAt: now.toISOString(), number, customer, text, media: null, button: null, quotedMessageId: '', transcription: null };
    const shown = [buttonId === null ? '' : `[button ${buttonId}]`, file === null ? '' : `[${file.name}]`, text === '' ? '' : JSON.stringify(text)].filter((part) => part !== '');
    this.print({ number: to, phoneNumber: from, arrow: '->', what: shown.join(' ') });
    if (buttonId !== null) {
      return { ...common, type: 'button', text: '', button: { id: buttonId, title: text === '' ? buttonId : text } };
    }
    if (file === null) {
      return { ...common, type: 'text' };
    }
    const media = this.keep(to, file);
    // The words of a voice note are what the text says. A note without a text stands for one that nobody understood.
    const transcription = VOICE_NOTE_TYPES.includes(file.contentType) ? { status: text === '' ? 'failed' as const : 'ready' as const } : null;
    return { ...common, type: typeOf(file.contentType), media, transcription };
  }

  async send({ number, to, content }: WhatsAppSend): Promise<SentWhatsAppMessage> {
    checkNumber(number);
    if (content.kind === 'template') {
      return this.sendTemplate({ number, to, content });
    }
    const { phoneNumber, wroteAtMs } = this.customerOf(number, to);
    if (this.dependencies.now().getTime() - wroteAtMs >= WINDOW_MS) {
      throw windowClosed();
    }
    this.print({ number, phoneNumber, arrow: '<-', what: describe(content) });
    return { messageId: this.newMessageId() };
  }

  async markRead({ number, messageId, typing }: WhatsAppReadMark): Promise<void> {
    checkNumber(number);
    this.dependencies.print(`${labelOf(number)} ${printableText(messageId)} read${typing ? ', typing' : ''}`);
  }

  async fetchMedia({ number, mediaId }: WhatsAppMediaAddress): Promise<WhatsAppMediaFile> {
    checkNumber(number);
    const file = this.files.get(keyOf(number, mediaId));
    if (file === undefined) {
      throw new WaldeWhatsAppError('media-expired', `This walde dev has no file ${mediaId} for the number "${number}". Send one with walde whatsapp receive --file.`);
    }
    return file;
  }

  /** To a phone number at any time, as the platform. */
  private sendTemplate({ number, to, content: { name, language, variables } }: Pick<WhatsAppSend, 'number' | 'to'> & { readonly content: Extract<WhatsAppContent, { kind: 'template' }> }): SentWhatsAppMessage {
    checkPhoneNumber(to);
    const phoneNumber = to.startsWith('+') ? to : this.customerOf(number, to).phoneNumber;
    const text = this.templates.find((template) => template.name === name)?.bodies.find((body) => body.language === language);
    if (text === undefined) {
      throw new WaldeWhatsAppError('template-not-approved', `The template "${name}" in "${language}" is not in dev/cloud/src/templates. Put its file there and start walde dev again.`);
    }
    const filled = text.body.replace(/\{\{([^{}]*)\}\}/g, (_placeholder, variable: string) => variables[variable]!);
    this.print({ number, phoneNumber, arrow: '<-', what: `[template ${name} ${language}] ${JSON.stringify(filled)}` });
    return { messageId: this.newMessageId() };
  }

  private customerOf(number: string, to: string): LocalCustomer {
    checkPhoneNumber(to);
    const customer = this.customers.get(keyOf(number, to.startsWith('+') ? customerIdOf(to) : to));
    if (customer !== undefined) {
      return customer;
    }
    throw to.startsWith('+') ? windowClosed() : new WaldeWhatsAppError(
      'customer-unknown',
      `No customer with the id ${to} has written to the number "${number}" since walde dev started. Send a message with walde whatsapp receive first.`,
    );
  }

  private keep(number: string, { name, contentType, base64 }: LocalWhatsAppFile): WaldeWhatsAppMedia {
    // Meta's ids are digits too.
    const id = String(this.dependencies.now().getTime()) + String(this.files.size);
    this.files.set(keyOf(number, id), { bytes: new Uint8Array(Buffer.from(base64, 'base64')), mimeType: contentType });
    // Only a document has a name on WhatsApp.
    return { id, mimeType: contentType, fileName: typeOf(contentType) === 'document' ? name : '' };
  }

  private newMessageId(): string {
    return `wamid.local-${this.dependencies.newId()}`;
  }

  private print({ number, phoneNumber, arrow, what }: { readonly number: string; readonly phoneNumber: string; readonly arrow: '->' | '<-'; readonly what: string }): void {
    this.dependencies.print(`${labelOf(number)} ${phoneNumber} ${arrow} ${printableText(what)}`);
  }
}

function checkNumber(identifier: string): void {
  if (!IDENTIFIER.test(identifier)) {
    throw new WaldeWhatsAppError('no-number', `"${identifier}" is not the identifier of a number: use lowercase letters, digits and dashes.`);
  }
}

function checkPhoneNumber(to: string): void {
  if (to.startsWith('+') && !PHONE_NUMBER.test(to)) {
    throw new WaldeWhatsAppError('invalid-message', 'A phone number has its country code and only digits after the "+", such as +390230561180.');
  }
}

function windowClosed(): WaldeWhatsAppError {
  return new WaldeWhatsAppError(
    'window-closed',
    'This customer has not written to this number in the last 24 hours, so WhatsApp delivers only a template. Under walde dev, send a message with walde whatsapp receive first.',
  );
}

function customerIdOf(phoneNumber: string): string {
  return `local.${phoneNumber.slice(1)}`;
}

function keyOf(number: string, id: string): string {
  return `${number} ${id}`;
}

function labelOf(number: string): string {
  return number === DEFAULT_NUMBER ? '[whatsapp]' : `[whatsapp ${number}]`;
}

function typeOf(contentType: string): 'image' | 'audio' | 'video' | 'document' {
  const [family] = contentType.split('/');
  return family === 'image' || family === 'audio' || family === 'video' ? family : 'document';
}

function describe(content: Exclude<WhatsAppContent, { kind: 'template' }>): string {
  if (content.kind === 'text') {
    return JSON.stringify(content.body);
  } else if (content.kind === 'buttons') {
    return `${JSON.stringify(content.body)} ${content.buttons.map(({ id, title }) => `[${title}: ${id}]`).join(' ')}`;
  } else {
    const name = content.kind === 'document' ? `${content.fileName} ` : '';
    return `[${content.kind} ${name}${content.url}]${content.caption === '' ? '' : ` ${JSON.stringify(content.caption)}`}`;
  }
}
