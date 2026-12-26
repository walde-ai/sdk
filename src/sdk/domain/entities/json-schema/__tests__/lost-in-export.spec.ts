import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { placeOfChangedValue, placeOfDroppedFields } from '../lost-in-export';

describe('placeOfChangedValue', () => {
  it.each<[string, z.ZodType]>([
    ['a transform', z.string().transform(Number)],
    ['a transform that names its result', z.string().transform(Number).pipe(z.number())],
    ['a pipe', z.string().pipe(z.coerce.number())],
    ['z.preprocess', z.preprocess(Number, z.number())],
    ['z.stringbool', z.stringbool()],
    ['a codec', z.codec(z.string(), z.number(), { decode: Number, encode: String })],
  ])('finds %s', (_, part) => {
    expect(placeOfChangedValue(z.object({ price: part }))).toBe('price');
    expect(placeOfChangedValue(z.object({ orders: z.array(z.object({ price: part.optional() })) }))).toBe('orders.price');
    expect(placeOfChangedValue(part)).toBe('');
  });

  it('finds nothing in a schema whose value stays as it came', () => {
    const schema = z.object({
      at: z.iso.datetime(), price: z.number().int().positive().default(1), kind: z.enum(['a', 'b']).nullable(), more: z.record(z.string(), z.union([z.string(), z.boolean()])),
    });
    expect(placeOfChangedValue(schema)).toBeNull();
  });

  it('finds nothing in what no library exports', () => {
    for (const schema of [undefined, null, 'text', {}, { safeParse: () => ({ success: true }) }]) {
      expect(placeOfChangedValue(schema)).toBeNull();
      expect(placeOfDroppedFields(schema)).toBeNull();
    }
  });
});

/** Which intersections lose a field is compared with Zod and with the check of the platform in `answer-schema-parity.test.ts` of packages/workflows. */
describe('placeOfDroppedFields', () => {
  const plain = z.object({ a: z.string() });
  const open = z.looseObject({ b: z.string() });

  it('names the fields that lead to an intersection with an open side', () => {
    expect(placeOfDroppedFields(plain.and(open))).toBe('');
    expect(placeOfDroppedFields(z.object({ quote: plain.and(open) }))).toBe('quote');
    expect(placeOfDroppedFields(z.object({ properties: z.object({ lines: z.array(z.tuple([plain.and(open)])) }) }))).toBe('properties.lines');
    expect(placeOfDroppedFields(z.object({ known: z.union([z.null(), z.record(z.string(), open.and(plain))]) }))).toBe('known');
  });

  it('finds nothing where an open object stands alone, and where both sides are closed', () => {
    expect(placeOfDroppedFields(z.object({ quote: open, other: plain.and(z.object({ b: z.string() })) }))).toBeNull();
  });

  it('finds nothing where the export leaves the two sides as they are, so that the open one still says it is open', () => {
    expect(placeOfDroppedFields(open.describe('What they sent').and(plain))).toBeNull();
    expect(placeOfDroppedFields(z.record(z.string(), z.any()).and(plain))).toBeNull();
  });
});
