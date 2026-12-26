import { describe, expect, it } from 'vitest';

import { stepOutputJson } from '../step-output-json';

/** A value inside `levels` lists. */
const nested = (levels: number): unknown => Array.from({ length: levels }).reduce<unknown>((inner) => [inner], 1);
const refusal = (path: PropertyKey[], message: string): object => ({ ok: false, issue: { path, message } });

describe('stepOutputJson', () => {
  it('writes what JSON.stringify writes', () => {
    const shared = { id: 1 };
    const output = { at: new Date(0), none: undefined, list: [undefined, null, -0, 1e300], twice: [shared, shared], text: 'è\u{1F355}', '': { '': 1 } };
    for (const value of [output, null, 'text', 7, true, [], {}]) {
      expect(stepOutputJson(value)).toEqual({ ok: true, body: JSON.stringify(value) });
    }
  });

  it.each([NaN, Infinity, -Infinity])('refuses %s and names the field, because JSON would write null', (value) => {
    const finite = 'must be a finite number';
    expect(stepOutputJson({ order: { lines: [{ total: 1 }, { total: value }] } })).toEqual(refusal(['order', 'lines', '1', 'total'], finite));
    expect(stepOutputJson({ first: { deep: [1] }, second: value })).toEqual(refusal(['second'], finite));
    expect(stepOutputJson(value)).toEqual(refusal([], finite));
    expect(stepOutputJson({ price: { toJSON: () => value } })).toEqual(refusal(['price'], finite));
  });

  it('takes 200 levels and refuses one more, however deep the value is', () => {
    expect(stepOutputJson(nested(200))).toMatchObject({ ok: true });
    expect(stepOutputJson({ note: nested(199), other: nested(199) })).toMatchObject({ ok: true });
    for (const output of [nested(201), { note: nested(200) }, nested(100_000)]) {
      expect(stepOutputJson(output)).toEqual(refusal([], 'is nested more than 200 levels deep'));
    }
  });

  it('refuses what JSON cannot write, without the value', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    for (const value of [undefined, () => 1, Symbol('x'), 10n, circular, { a: 10n }]) {
      expect(stepOutputJson(value)).toEqual(refusal([], 'cannot be written as JSON'));
    }
  });
});
