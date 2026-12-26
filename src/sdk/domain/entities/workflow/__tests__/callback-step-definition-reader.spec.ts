import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';

import { CallbackStepDefinitionReader } from '../callback-step-definition-reader';
import { WaldeCallbackStep, type WaldeCallbackStepClass } from '../walde-callback-step';

const FILE = '/home/anna/shop/dev/cloud/src/steps/request-quote.ts';
const SOURCE = 'dev/cloud/src/steps/request-quote.ts';
const Quote = z.object({ quoteStatus: z.enum(['offered', 'declined']), priceCents: z.number().int().optional() });

/** The class of a step file whose members a test gives. */
function stepWith(members: object): WaldeCallbackStepClass {
  return class RequestQuote extends WaldeCallbackStep<unknown, unknown> {
    readonly inputSchema = z.object({ sku: z.string() });
    readonly outputSchema = Quote;

    constructor() {
      super();
      Object.assign(this, members);
    }

    async send(): Promise<void> {}
  };
}

const read = (members: object) => new CallbackStepDefinitionReader().fromClass(stepWith(members), FILE);

describe('CallbackStepDefinitionReader', () => {
  it('answers the step by the name of its file, with the schema of its answer as whoever sends it has to write it', () => {
    const stepClass = stepWith({ outputSchema: Quote.extend({ currency: z.string().default('EUR'), details: z.strictObject({ note: z.string() }) }), triggers: [] });
    expect(new CallbackStepDefinitionReader().fromClass(stepClass, FILE)).toEqual({
      name: 'request-quote',
      stepClass,
      outputSchema: {
        type: 'object',
        properties: {
          quoteStatus: { type: 'string', enum: ['offered', 'declined'] },
          priceCents: expect.objectContaining({ type: 'integer' }),
          currency: { type: 'string', default: 'EUR' },
          details: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'], additionalProperties: false },
        },
        required: ['quoteStatus', 'details'],
      },
    });
  });

  const notJson = 'Walde checks the callback itself, so transforms and dates are not possible; use z.iso.datetime() for a time.';
  const flags = 'JSON Schema cannot hold its flags. Write it without the flags i, m, s, v, and y, for example [A-Za-z] for a letter of either case.';
  const extra = 'with one that accepts extra fields (z.looseObject or .catchall). Walde would drop those extra fields. Write one z.object({...}), or one z.looseObject({...}) to keep every field.';
  const open = Quote.and(z.looseObject({}));
  /** A schema of another library, whose export fails on the output side alone. */
  const otherLibrary = { '~standard': { jsonSchema: { input: () => ({ type: 'object' }), output: () => { throw new Error('No transforms.'); } } } };

  it.each<[string, object, string]>([
    ['triggers', { triggers: [WaldeTrigger.schedule('daily', WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome'))] }, 'The callback step "request-quote" declares triggers; only a workflow can run it.'],
    ['a trigger that is no list', { triggers: 'daily' }, 'The callback step "request-quote" declares triggers; only a workflow can run it.'],
    ['no outputSchema', { outputSchema: undefined }, 'The callback step "request-quote" has no outputSchema; declare what the other system must send back.'],
    ['a transform', { outputSchema: z.object({ price: z.string().transform(Number) }) }, `The outputSchema of the callback step "request-quote" cannot be written as JSON Schema: a transform or a pipe changes "price". ${notJson}`],
    ['a transform of the whole', { outputSchema: Quote.transform((quote) => quote) }, `The outputSchema of the callback step "request-quote" cannot be written as JSON Schema: a transform or a pipe changes the value. ${notJson}`],
    ['a pipe', { outputSchema: z.object({ price: z.string().pipe(z.coerce.number()) }) }, `The outputSchema of the callback step "request-quote" cannot be written as JSON Schema: a transform or a pipe changes "price". ${notJson}`],
    ['a date', { outputSchema: z.object({ at: z.date() }) }, `The outputSchema of the callback step "request-quote" cannot be written as JSON Schema: Date cannot be represented in JSON Schema. ${notJson}`],
    ['a transform of another library', { outputSchema: otherLibrary }, `The outputSchema of the callback step "request-quote" cannot be written as JSON Schema: No transforms. ${notJson}`],
    ['a pattern with flags', { outputSchema: z.object({ code: z.string().regex(/^[a-z]+$/i) }) }, `The outputSchema of the callback step "request-quote" has the regular expression /^[a-z]+$/i, and ${flags}`],
    ['fields that would be dropped', { outputSchema: open }, `The outputSchema of the callback step "request-quote" combines an object ${extra}`],
    ['fields that would be dropped inside', { outputSchema: z.object({ quote: z.object({ parts: z.array(open) }) }) }, `The outputSchema of the callback step "request-quote" combines, at "quote.parts", an object ${extra}`],
    ['a text as its answer', { outputSchema: z.string() }, 'The outputSchema of the callback step "request-quote" is not an object.'],
    ['a list as its answer', { outputSchema: z.array(Quote) }, 'The outputSchema of the callback step "request-quote" is not an object.'],
    ['no answer', { outputSchema: WaldeInput.none() }, 'The outputSchema of the callback step "request-quote" is not an object.'],
    ['a schema of an older library', { outputSchema: { safeParse: () => ({ success: true }) } }, 'The outputSchema of the callback step "request-quote" has no JSON Schema export. Use zod 4.2.0 or later.'],
  ])('refuses %s, by the file', (_, members, message) => {
    expect(() => read(members)).toThrow(new Error(`${SOURCE}: ${message}`));
  });

  it('refuses a class that cannot be created', () => {
    class RequestQuote extends WaldeCallbackStep<unknown, unknown> {
      readonly inputSchema = z.object({});
      readonly outputSchema = Quote;

      constructor() {
        super();
        throw new Error('no provider');
      }

      async send(): Promise<void> {}
    }
    expect(() => new CallbackStepDefinitionReader().fromClass(RequestQuote, FILE)).toThrow(new Error(`${SOURCE}: The callback step "request-quote" cannot be created: no provider`));
  });
});
