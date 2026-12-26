import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { type JsonSchemaDocument, exportJsonSchema } from '../../json-schema/export-json-schema';
import type { JsonSchemaPart } from '../../json-schema/json-schema-part';
import { checkWaitDuration, checkWaitTime } from '../check-wait-time';
import { MAX_WAIT_SECONDS } from '../workflow-limits';

const LABEL = 'The workflow "HandlePickup"';
const TIME = z.iso.datetime({ offset: true });

function documentOf(schema: z.ZodType): JsonSchemaDocument {
  const exported = exportJsonSchema(schema, 'output', 'lenient');
  if (exported.kind === 'failed') {
    throw new Error('The schema of this test has no export.');
  }
  return exported.schema;
}

/** The type at a path of a state, as the recorder of the callbacks finds it. */
function partAt(document: JsonSchemaDocument, path: readonly string[]): JsonSchemaPart {
  let schema: any = document;
  for (const name of path) {
    schema = (schema.anyOf?.find((branch: any) => branch.properties !== undefined) ?? schema).properties[name];
  }
  return { document, schema };
}

const checkIn = (stateSchema: JsonSchemaDocument, path: readonly string[]) =>
  checkWaitTime({ key: 'pickup', label: LABEL, stateSchema, time: { path, part: partAt(stateSchema, path) } });
const check = (state: z.ZodType, ...path: readonly string[]) => checkIn(documentOf(state), path);

const GOOD = { problems: [], warnings: [] };

describe('checkWaitTime', () => {
  it.each<[string, z.ZodType]>([
    ['a time with an offset', TIME],
    ['a time in UTC', z.iso.datetime()],
    ['a time in the older form of Zod', z.string().datetime({ offset: true })],
    ['a time with a default', TIME.default('2026-12-27T09:00:00Z')],
  ])('accepts %s', (_, pickupAt) => {
    expect(check(z.object({ pickupAt }), 'pickupAt')).toEqual(GOOD);
  });

  it('accepts a time inside an object, and one behind a reference', () => {
    expect(check(z.object({ order: z.object({ pickupAt: TIME }) }), 'order', 'pickupAt')).toEqual(GOOD);
    const document = {
      type: 'object', properties: { pickupAt: { $ref: '#/$defs/time' } }, required: ['pickupAt'], $defs: { time: { type: 'string', format: 'date-time' } },
    } as JsonSchemaDocument;
    expect(checkIn(document, ['pickupAt'])).toEqual(GOOD);
  });

  it.each<[string, z.ZodType]>([
    ['any text', z.string()],
    ['a text with a pattern of its own', z.string().regex(/^2/)],
    // Zod exports no format for these two, so nothing tells them from another text. Their values fail in the run.
    ['a time without an offset', z.iso.datetime({ local: true })],
    ['a time of day', z.iso.time()],
  ])('warns of %s, which can hold a value that is no time', (_, pickupAt) => {
    expect(check(z.object({ pickupAt }), 'pickupAt')).toEqual({
      problems: [],
      warnings: [`${LABEL}: the step "pickup" waits until "pickupAt", which accepts any text. Declare it as z.iso.datetime({ offset: true }), so that a wrong time is refused when it is written.`],
    });
  });

  it.each<[string, z.ZodType]>([
    ['a type that says nothing', z.unknown()],
    ['a combined type', z.intersection(TIME, z.string())],
  ])('warns that %s could not be checked', (_, pickupAt) => {
    expect(check(z.object({ pickupAt }), 'pickupAt')).toEqual({
      problems: [], warnings: [`${LABEL}: the type of "pickupAt" read by the step "pickup" could not be checked.`],
    });
  });

  it.each<[string, z.ZodType, string]>([
    ['a date alone', z.iso.date(), 'string with the format "date"'],
    ['another format', z.email(), 'string with the format "email"'],
    ['a time that can be null', TIME.nullable(), 'string or null'],
    ['a number, whose unit nobody knows', z.number(), 'number'],
    ['a list', z.array(TIME), 'array of string'],
    ['an object', z.object({ at: TIME }), 'object { at: string }'],
    ['one of two types', z.union([TIME, z.number()]), 'string or number'],
    ['one of some texts', z.enum(['today', 'tomorrow']), '"today" or "tomorrow"'],
  ])('refuses %s', (_, pickupAt, type) => {
    expect(check(z.object({ pickupAt }), 'pickupAt')).toEqual({
      problems: [`The step "pickup" waits until "pickupAt", which is ${type}; use a string with a date, a time and an offset, such as z.iso.datetime({ offset: true }).`],
      warnings: [],
    });
  });

  it('leaves an optional field at the top to the check of the paths', () => {
    expect(check(z.object({ pickupAt: TIME.optional() }), 'pickupAt')).toEqual(GOOD);
    expect(check(z.object({ order: z.object({ pickupAt: TIME }).optional() }), 'order', 'pickupAt')).toEqual(GOOD);
  });

  it.each<[string, z.ZodType, string]>([
    ['the time', z.object({ pickupAt: TIME.optional() }), 'pickupAt'],
    ['an object that can be null', z.object({ pickupAt: TIME }).nullable(), 'order'],
  ])('refuses a path on which %s can be missing', (_, order, part) => {
    expect(check(z.object({ order }), 'order', 'pickupAt')).toEqual({
      problems: [`The step "pickup" waits until "order.pickupAt", and "${part}" is optional there.`], warnings: [],
    });
  });
});

describe('checkWaitDuration', () => {
  it.each([1, 172_800, MAX_WAIT_SECONDS])('accepts %i seconds', (value) => {
    expect(checkWaitDuration('coolOff', { value, given: '"given"' })).toEqual([]);
  });

  it.each<[number | null, string]>([
    [0, '"0s"'], [MAX_WAIT_SECONDS + 1, '"31536001s"'], [366 * 86_400, '"366d"'], [null, '"1.5d"'], [null, '5'],
  ])('refuses %j, written as %s', (value, given) => {
    expect(checkWaitDuration('coolOff', { value, given })).toEqual([
      `The step "coolOff" waits for ${given}; a wait is a whole number followed by s, m, h or d, from 1 second to 365 days, such as '30m' or '2d'.`,
    ]);
  });
});
