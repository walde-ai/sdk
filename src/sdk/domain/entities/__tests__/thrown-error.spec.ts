import { describe, expect, it } from 'vitest';

import { errorLogFields, thrownText, toError } from '../thrown-error';

/** An error whose `message` is not the string that its type promises. */
const errorWith = (message: unknown): Error => Object.assign(new Error('replaced'), { message });
const circular: Record<string, unknown> = {};
circular.self = circular;
const throwingMessage = Object.defineProperty(new Error('replaced'), 'message', { get: () => { throw new Error('no message for you'); } });
const NO_TEXT = 'the task threw a value that has no text';

describe('thrownText', () => {
  it.each<[string, unknown, string]>([
    ['an error', new Error('No pineapple here'), 'No pineapple here'],
    ['an error without a message', new Error(), ''],
    ['a text', 'plain', 'plain'],
    ['undefined', undefined, 'undefined'],
    ['an object', { code: 7 }, '[object Object]'],
    ['an object without a prototype', Object.create(null), NO_TEXT],
    ['a message that is an object', errorWith({ status: 400, detail: 'no such order' }), '{"status":400,"detail":"no such order"}'],
    ['a message that is a number', errorWith(404), '404'],
    ['a message that is a list', errorWith(['a', 'b']), '["a","b"]'],
    ['a message that is undefined', errorWith(undefined), ''],
    ['a message that is null', errorWith(null), ''],
    ['a message that is a symbol', errorWith(Symbol('x')), 'Symbol(x)'],
    ['a message that JSON cannot hold', errorWith(circular), NO_TEXT],
    ['a message that throws when it is read', throwingMessage, NO_TEXT],
  ])('writes %s', (_name, thrown, expected) => {
    expect(thrownText(thrown)).toBe(expected);
  });
});

describe('errorLogFields', () => {
  it('keeps the name, the text and the stack', () => {
    const error = new TypeError('No pineapple here');
    expect(errorLogFields(error)).toEqual({ errorName: 'TypeError', errorMessage: 'No pineapple here', errorStack: error.stack });
  });

  it('masks the token of a callback step in the text and in the stack', () => {
    const fields = errorLogFields(new Error('https://api.walde.ai/v1/workflow-steps/complete/wct_aB-_9?a=1 is not reachable'));
    expect(fields.errorMessage).toBe('https://api.walde.ai/v1/workflow-steps/complete/[completion token]?a=1 is not reachable');
    expect(fields.errorStack).toContain(fields.errorMessage);
    expect(fields.errorStack).not.toContain('wct_');
  });

  it('holds no token of the errors that caused it', () => {
    const cause = new Error('refused', { cause: new Error('https://api.walde.ai/v1/workflow-steps/complete/wct_aB-_9') });
    const fields = errorLogFields(new TypeError('fetch failed', { cause }));
    expect(fields.errorMessage).toBe('fetch failed');
    expect(JSON.stringify(fields)).not.toContain('wct_');
  });

  it('leaves out what cannot be read or written', () => {
    const throwing = { get: (): never => { throw new Error('nothing for you'); } };
    const broken = Object.defineProperties(new Error('replaced'), { name: throwing, message: throwing, stack: throwing });
    expect(errorLogFields(broken)).toEqual({ errorMessage: NO_TEXT });
    expect(errorLogFields(Object.assign(new Error('boom'), { name: circular, stack: ['a'] }))).toEqual({ errorMessage: 'boom', errorStack: '["a"]' });
  });
});

describe('toError', () => {
  it('keeps an error as it is and wraps every other value', () => {
    const error = errorWith(['a']);
    expect(toError(error)).toBe(error);
    expect(toError('plain')).toEqual(new Error('plain'));
    expect(toError(Object.create(null))).toEqual(new Error(NO_TEXT));
  });
});
