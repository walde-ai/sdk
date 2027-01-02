import { beforeEach, describe, expect, it } from 'vitest';

import { WaldeWhatsApp } from '@/sdk/domain/entities/channel-connectors';
import type { WhatsAppContent } from '@/sdk/domain/entities/whatsapp-content';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { LocalWhatsAppMessage } from '@/sdk/domain/ports/out/local-whatsapp-client';
import { LocalWhatsApp } from '../local-whatsapp';

const ADA = '+393335550123';
const sound = (contentType: string) => ({ name: 'note.ogg', contentType, base64: Buffer.from('sound').toString('base64') });

describe('LocalWhatsApp', () => {
  let lines: string[];
  let nowMs: number;
  let whatsapp: LocalWhatsApp;

  beforeEach(() => {
    [lines, nowMs] = [[], Date.parse('2026-12-30T10:00:00.000Z')];
    let id = 0;
    whatsapp = new LocalWhatsApp({ now: () => new Date(nowMs), newId: () => String(id += 1), print: (line) => lines.push(line) });
  });

  const receive = (message: Partial<LocalWhatsAppMessage> = {}) => {
    const payload = whatsapp.receive({ from: ADA, to: 'default', text: 'Is there bread?', buttonId: null, file: null, ...message });
    // What a task gets must pass the schema that it declares.
    expect(WaldeWhatsApp.Message.payload.safeParse(payload).success).toBe(true);
    return payload;
  };
  const send = async (content: WhatsAppContent = { kind: 'text', body: 'Yes' }, to = ADA, number = 'default') => await whatsapp.send({ number, to, content, sendKey: 'k' });

  it('prints the message and the answer as one conversation', async () => {
    const { customer } = receive();
    expect(await send()).toEqual({ messageId: 'wamid.local-2' });
    await send({ kind: 'buttons', body: 'Shall we?', buttons: [{ id: 'yes', title: 'Yes' }] }, customer.id);
    await send({ kind: 'image', url: 'https://a.example/b.jpg', caption: 'Bread' });
    await send({ kind: 'document', url: 'https://a.example/b.pdf', fileName: 'b.pdf', caption: '' });
    await whatsapp.markRead({ number: 'default', messageId: 'wamid.local-1', typing: true });
    expect(lines).toEqual([
      '[whatsapp] +393335550123 -> "Is there bread?"',
      '[whatsapp] +393335550123 <- "Yes"',
      '[whatsapp] +393335550123 <- "Shall we?" [Yes: yes]',
      '[whatsapp] +393335550123 <- [image https://a.example/b.jpg] "Bread"',
      '[whatsapp] +393335550123 <- [document b.pdf https://a.example/b.pdf]',
      '[whatsapp] wamid.local-1 read, typing',
    ]);
  });

  it('prints another number, and nothing that a terminal obeys', async () => {
    receive({ to: 'bookings', text: 'a\u001b[2Jb' });
    await send(undefined, ADA, 'bookings');
    expect(lines).toEqual(['[whatsapp bookings] +393335550123 -> "a\\u001b[2Jb"', '[whatsapp bookings] +393335550123 <- "Yes"']);
  });

  it('gives a button its id, and the text as its title', () => {
    expect(receive({ buttonId: 'yes', text: 'Yes' })).toMatchObject({ type: 'button', text: '', button: { id: 'yes', title: 'Yes' } });
    expect(receive({ buttonId: 'yes', text: '' }).button).toEqual({ id: 'yes', title: 'yes' });
  });

  it('keeps a file for the number that it came to', async () => {
    const { type, text, media, transcription } = receive({ file: { name: 'a.pdf', contentType: 'application/pdf', base64: Buffer.from('bill').toString('base64') } });
    expect({ type, text, name: media?.fileName, transcription }).toEqual({ type: 'document', text: 'Is there bread?', name: 'a.pdf', transcription: null });
    const file = await whatsapp.fetchMedia({ number: 'default', mediaId: media!.id });
    expect({ text: Buffer.from(file.bytes).toString(), mimeType: file.mimeType }).toEqual({ text: 'bill', mimeType: 'application/pdf' });
    await expect(whatsapp.fetchMedia({ number: 'bookings', mediaId: media!.id })).rejects.toMatchObject({ reason: 'media-expired' });
  });

  it('takes a voice note with its words, one that nobody understood, and a song that is neither', () => {
    expect(receive({ file: sound('audio/ogg') })).toMatchObject({ type: 'audio', text: 'Is there bread?', media: { fileName: '' }, transcription: { status: 'ready' } });
    expect(receive({ file: sound('audio/ogg'), text: '' })).toMatchObject({ type: 'audio', text: '', transcription: { status: 'failed' } });
    expect(receive({ file: sound('audio/mpeg'), text: '' })).toMatchObject({ type: 'audio', transcription: null });
  });

  it('refuses what the platform refuses', async () => {
    await expect(send()).rejects.toMatchObject({ reason: 'window-closed' });
    await expect(send(undefined, 'IT.1')).rejects.toMatchObject({ reason: 'customer-unknown' });
    receive();
    await expect(send(undefined, ADA, 'bookings')).rejects.toMatchObject({ reason: 'window-closed' });
    await expect(send(undefined, '+39 333')).rejects.toMatchObject({ reason: 'invalid-message' });
    await expect(send(undefined, ADA, 'Not one')).rejects.toMatchObject({ reason: 'no-number' });
    nowMs += 24 * 60 * 60 * 1_000;
    await expect(send()).rejects.toMatchObject({ reason: 'window-closed' });
  });

  it('sends a template of the project at any time, with its text filled in, and refuses another', async () => {
    const template = (name: string, to = ADA) => send({ kind: 'template', name, language: 'it', variables: { name: 'Ada' } }, to);
    whatsapp.templates = [{ name: 'order-ready', category: 'UTILITY', variables: [{ name: 'name', example: 'Giulia' }], bodies: [{ language: 'it', body: 'Ciao {{name}}, è pronto. A presto {{name}}!' }] }];
    await template('order-ready');
    const { customer } = receive();
    nowMs += 24 * 60 * 60 * 1_000;
    await template('order-ready', customer.id);
    const line = '[whatsapp] +393335550123 <- [template order-ready it] "Ciao Ada, è pronto. A presto Ada!"';
    expect([lines[0], lines[2]]).toEqual([line, line]);
    await expect(template('order-late')).rejects.toMatchObject({ reason: 'template-not-approved' });
    await expect(send({ kind: 'template', name: 'order-ready', language: 'en', variables: {} })).rejects.toMatchObject({ reason: 'template-not-approved' });
    await expect(template('order-ready', 'IT.1')).rejects.toMatchObject({ reason: 'customer-unknown' });
    await expect(template('order-ready', '+39 333')).rejects.toMatchObject({ reason: 'invalid-message' });
  });

  it.each([
    [{ from: '0333' }, 'is not a phone number'],
    [{ to: 'Not one' }, 'is not the identifier'],
    [{ text: '' }, 'The message is empty'],
    [{ buttonId: 'yes', file: sound('audio/ogg') }, 'a button or a file'],
  ])('does not deliver %j', (message, why) => {
    expect(() => whatsapp.receive({ from: ADA, to: 'default', text: 'Hi', buttonId: null, file: null, ...message })).toThrow(WaldeValidationError);
    expect(() => whatsapp.receive({ from: ADA, to: 'default', text: 'Hi', buttonId: null, file: null, ...message })).toThrow(why);
    expect(lines).toEqual([]);
  });
});
