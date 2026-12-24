import { describe, expect, it } from 'vitest';

import { parseFeedEnvelope } from '@/sdk/domain/entities/feed-envelope';

const envelope = { v: 1, id: '3f0c9d1e-6a0b-4a57-9a35-0f6f7f0d2b11', publishedAt: '2026-12-22T10:15:30.123Z', message: { status: 'shipped' } };

describe('parseFeedEnvelope', () => {
  it('reads an envelope and drops members it does not know', () => {
    expect(parseFeedEnvelope(JSON.stringify({ ...envelope, later: true }))).toEqual(envelope);
  });

  it.each([
    ['text that is no JSON', 'nope'],
    ['a JSON string', '"x"'],
    ['null', 'null'],
    ['another version', JSON.stringify({ ...envelope, v: 2 })],
    ['no id', JSON.stringify({ ...envelope, id: undefined })],
    ['no time', JSON.stringify({ ...envelope, publishedAt: 5 })],
    ['a message that is an array', JSON.stringify({ ...envelope, message: [] })],
    ['a message that is a string', JSON.stringify({ ...envelope, message: 'x' })],
  ])('answers null for %s', (_case, text) => {
    expect(parseFeedEnvelope(text)).toBeNull();
  });
});
