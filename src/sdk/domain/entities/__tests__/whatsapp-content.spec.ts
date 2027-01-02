import { describe, expect, it } from 'vitest';

import { WaldeWhatsAppError } from '@/sdk/domain/errors';
import { checkWhatsAppContent, type WhatsAppContent } from '../whatsapp-content';
import { RepeatableSendCount } from '../repeatable-send-count';

const button = (id: string, title = id) => ({ id, title });

describe('what a task sends on WhatsApp', () => {
  it.each<readonly [WhatsAppContent]>([
    [{ kind: 'text', body: 'x'.repeat(4_096) }],
    // One sign of a person, two units of UTF-16.
    [{ kind: 'text', body: '\u{1F35E}'.repeat(4_096) }],
    [{ kind: 'buttons', body: 'Shall we?', buttons: [button('a'), button('b'), button('c', 'x'.repeat(20))] }],
    [{ kind: 'image', url: 'https://example.com/a.jpg', caption: '' }],
    [{ kind: 'document', url: 'https://example.com/a.pdf', fileName: 'a.pdf', caption: 'The bill' }],
    [{ kind: 'template', name: 'order-ready', language: 'it', variables: { name: 'x'.repeat(1_024), order: 'a    b' } }],
  ])('takes what WhatsApp takes', (content) => {
    expect(() => checkWhatsAppContent(content)).not.toThrow();
  });

  it.each([
    [{ kind: 'text', body: ' ' }, 'text(): the text is empty.'],
    [{ kind: 'text', body: undefined }, 'text(): the text must be a string.'],
    [{ kind: 'text', body: 'x'.repeat(4_097) }, 'text(): the text has more than 4096 characters.'],
    [{ kind: 'buttons', body: 'x'.repeat(1_025), buttons: [button('a')] }, 'buttons(): body has more than 1024 characters.'],
    [{ kind: 'buttons', body: 'Shall we?', buttons: [] }, 'buttons() takes 1 to 3 buttons.'],
    [{ kind: 'buttons', body: 'Shall we?', buttons: ['a', 'b', 'c', 'd'].map((id) => button(id)) }, 'buttons() takes 1 to 3 buttons.'],
    [{ kind: 'buttons', body: 'Shall we?', buttons: [button('a', 'x'.repeat(21))] }, 'buttons(): the title of a button has more than 20 characters.'],
    [{ kind: 'buttons', body: 'Shall we?', buttons: [null] }, 'buttons(): the id of a button must be a string.'],
    [{ kind: 'buttons', body: 'Shall we?', buttons: [button('a', 'Yes'), button('b', 'Yes')] }, 'buttons() has two buttons with the same title.'],
    [{ kind: 'image', url: 'http://example.com/a.jpg', caption: '' }, 'image() needs a url that starts with https://, because Meta fetches the file from it.'],
    [{ kind: 'image', url: 'a.jpg', caption: '' }, 'image() needs a url that starts with https://, because Meta fetches the file from it.'],
    [{ kind: 'document', url: 'https://example.com/a.pdf', fileName: '', caption: '' }, 'document(): fileName is empty.'],
    [{ kind: 'template', name: 'order-ready', language: 'it', variables: { order: ' ' } }, 'template(): the variable "order" is empty.'],
    [{ kind: 'template', name: 'order-ready', language: 'it', variables: { order: 7 } }, 'template(): the variable "order" must be a string.'],
    [{ kind: 'template', name: 'order-ready', language: 'it', variables: { order: 'x'.repeat(1_025) } }, 'template(): the variable "order" has more than 1024 characters.'],
    [{ kind: 'template', name: 'order-ready', language: 'it', variables: { order: 'a\nb' } }, 'template(): the variable "order" has a new line, a tab, or more than four spaces in a row, which Meta does not take.'],
  ])('refuses %j', (content, message) => {
    const check = (): void => checkWhatsAppContent(content as WhatsAppContent);
    expect(check).toThrow(WaldeWhatsAppError);
    expect(check).toThrow(message);
  });
});

describe('RepeatableSendCount', () => {
  it('counts sends that are alike, and gives the place of a failed one away again', () => {
    const count = new RepeatableSendCount();
    expect([count.take('a'), count.take('a'), count.take('b'), count.take('a')]).toEqual([1, 2, 1, 3]);
    count.giveBack('a', 2);
    expect([count.take('a'), count.take('a')]).toEqual([2, 4]);
  });
});
