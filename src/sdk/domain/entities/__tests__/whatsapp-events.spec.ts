import { describe, expect, it } from 'vitest';

import { WaldeWhatsApp } from '../channel-connectors';
import { WaldeEvent, isWaldeEventDefinition } from '../walde-event';
import type { WaldeWhatsAppCustomerMessage, WaldeWhatsAppMessageStatus } from '../whatsapp-events';

const MESSAGE: WaldeWhatsAppCustomerMessage = {
  messageId: 'wamid.HBgMMzkzMzM1NTUwMTIz',
  sentAt: '2026-12-23T09:14:02Z',
  number: { identifier: 'default', phoneNumber: '+390230561180' },
  customer: { id: 'IT.13491208655302741918', phoneNumber: '+393335550123', name: 'Giulia' },
  type: 'text',
  text: 'Avete ancora pane di segale?',
  media: null,
  button: null,
  quotedMessageId: '',
  transcription: null,
};

const STATUS: WaldeWhatsAppMessageStatus = {
  messageId: 'wamid.HBgMMzkzMzM1NTUwMTIz',
  status: 'delivered',
  at: '2026-12-23T09:14:09Z',
  number: MESSAGE.number,
  customer: { id: MESSAGE.customer.id, phoneNumber: '' },
  error: null,
};

const issuesOf = (event: { payload: typeof WaldeWhatsApp.Message.payload | typeof WaldeWhatsApp.Status.payload }, value: unknown): string[] =>
  (event.payload.safeParse(value).error?.issues ?? []).map(({ path, message }) => `${path.map(String).join('.')}: ${message}`);

describe('the events of WaldeWhatsApp', () => {
  it('are definitions a trigger takes, under names that no project can define', () => {
    for (const [event, name] of [[WaldeWhatsApp.Message, 'walde.whatsapp.message'], [WaldeWhatsApp.Status, 'walde.whatsapp.status']] as const) {
      expect(isWaldeEventDefinition(event)).toBe(true);
      expect(Object.isFrozen(event)).toBe(true);
      expect(event.name).toBe(name);
      expect(() => WaldeEvent.define({ name, payload: WaldeWhatsApp.Message.payload })).toThrow('is reserved to the platform');
    }
  });

  it.each<[string, Partial<WaldeWhatsAppCustomerMessage>]>([
    ['a text', {}],
    ['a photo without a caption', { type: 'image', text: '', media: { id: '1', mimeType: 'image/jpeg', fileName: '' } }],
    ['a button', { type: 'button', text: '', button: { id: 'yes', title: 'Sì' } }],
    ['a voice note with its text', { type: 'audio', text: 'Vorrei due pani', media: { id: '2', mimeType: 'audio/ogg', fileName: '' }, transcription: { status: 'ready' } }],
    ['a voice note that nobody could understand', { type: 'audio', text: '', media: { id: '2', mimeType: 'audio/ogg', fileName: '' }, transcription: { status: 'failed' } }],
  ])('accept %s as it is', (_label, members) => {
    const message = { ...MESSAGE, ...members };

    expect(WaldeWhatsApp.Message.payload.safeParse(message)).toEqual({ success: true, data: message });
  });

  it('keep a member that a later platform adds', () => {
    const message = { ...MESSAGE, location: { latitude: 45.4 } };

    expect(WaldeWhatsApp.Message.payload.safeParse(message).data).toEqual(message);
  });

  it('refuse a message that lacks a member or has another type, without the words of the customer', () => {
    const { transcription: _transcription, ...withoutTranscription } = MESSAGE;

    expect(issuesOf(WaldeWhatsApp.Message, withoutTranscription)).toEqual(['transcription: Invalid input: expected object']);
    expect(issuesOf(WaldeWhatsApp.Message, { ...MESSAGE, text: ['a secret'], type: 'secret', customer: { id: 1, phoneNumber: '', name: '' } })).toEqual([
      'customer.id: Invalid input: expected string',
      'type: Invalid input: expected one of text, image, document, audio, video, button, unsupported',
      'text: Invalid input: expected string',
    ]);
    expect(issuesOf(WaldeWhatsApp.Message, { ...MESSAGE, transcription: { status: 'pending' } })).toEqual(['transcription.status: Invalid input: expected one of ready, failed']);
    for (const value of [undefined, null, [], 'text']) {
      expect(issuesOf(WaldeWhatsApp.Message, value)).toEqual([': Invalid input: expected object']);
    }
  });

  it('accept every status, and a reason that this SDK does not know yet', () => {
    for (const status of ['sent', 'delivered', 'read'] as const) {
      expect(WaldeWhatsApp.Status.payload.safeParse({ ...STATUS, status }).success).toBe(true);
    }
    expect(WaldeWhatsApp.Status.payload.safeParse({ ...STATUS, status: 'failed', error: { reason: 'a-new-one', message: 'No.' } }).success).toBe(true);
    expect(issuesOf(WaldeWhatsApp.Status, { ...STATUS, status: 'lost', error: 'no' })).toEqual([
      'status: Invalid input: expected one of sent, delivered, read, failed',
      'error: Invalid input: expected object',
    ]);
  });
});
