import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeSchedule } from '@/sdk/domain/entities/schedule';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';

import { HumanStepDefinitionReader } from '../human-step-definition-reader';
import { WaldeHumanStep, type WaldeHumanQuestion, type WaldeHumanStepClass } from '../walde-human-step';

const FILE = '/home/anna/shop/dev/cloud/src/steps/approve-refund.ts';
const SOURCE = 'dev/cloud/src/steps/approve-refund.ts';
const STEP = 'the human step "approve-refund"';
const Decision = z.object({ refundDecision: z.enum(['approve', 'reject']) });
const FileList = z.array(z.object({ id: z.string(), name: z.string(), contentType: z.string() }));

/** The class of a step file whose members a test gives, as a project that no compiler has checked can have them. */
function stepWith(members: object): WaldeHumanStepClass {
  return class ApproveRefund extends WaldeHumanStep<unknown, unknown> {
    readonly inputSchema = z.object({ amount: z.string() });
    readonly outputSchema = Decision;
    readonly channels = ['whatsapp'] as const;
    readonly reply = {} as never;

    constructor() {
      super();
      Object.assign(this, { choices: { approve: 'Approve', reject: 'Reject' }, reply: { refundDecision: 'answer' }, ...members });
    }

    async ask(): Promise<WaldeHumanQuestion> {
      throw new Error('Nobody asks at the push.');
    }
  };
}

const read = (members: object) => new HumanStepDefinitionReader().fromClass(stepWith(members), FILE);
/** A step that is answered in the person's own words, or with files. */
const readFree = (schema: z.ZodType, reply: object) => read({ outputSchema: schema, choices: {}, reply });

describe('HumanStepDefinitionReader', () => {
  it('answers the step by the name of its file, with how it asks and what its answer fills', () => {
    const outputSchema = Decision.extend({ receipts: FileList.default([]) });
    const stepClass = stepWith({ outputSchema, reply: { refundDecision: 'answer', receipts: 'files' }, triggers: [] });
    expect(new HumanStepDefinitionReader().fromClass(stepClass, FILE)).toEqual({
      name: 'approve-refund',
      stepClass,
      human: {
        outputSchema: expect.objectContaining({ type: 'object', required: ['refundDecision'] }),
        channels: ['whatsapp'],
        choices: [{ key: 'approve', label: 'Approve' }, { key: 'reject', label: 'Reject' }],
        reply: { refundDecision: 'answer', receipts: 'files' },
      },
    });
  });

  it('keeps the choices in the order of the class, because the buttons stand in it', () => {
    expect(read({ choices: { reject: 'No', approve: 'Yes' } }).human.choices.map(({ key }) => key)).toEqual(['reject', 'approve']);
  });

  it('asks for an answer in the own words of the person when the class declares no choices', () => {
    class ApproveRefund extends WaldeHumanStep<unknown, { comment: string }> {
      readonly inputSchema = z.object({});
      readonly outputSchema = z.object({ comment: z.string().min(3) });
      readonly channels = ['whatsapp'] as const;
      readonly reply = { comment: 'answer' } as const;

      async ask(): Promise<WaldeHumanQuestion> {
        throw new Error('Nobody asks at the push.');
      }
    }
    expect(new HumanStepDefinitionReader().fromClass(ApproveRefund, FILE).human).toMatchObject({ choices: [], reply: { comment: 'answer' } });
  });

  it.each<[string, object, string]>([
    ['triggers', { triggers: [WaldeTrigger.schedule('daily', WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome'))] }, 'The human step "approve-refund" declares triggers; only a workflow can run it.'],
    ['no outputSchema', { outputSchema: undefined }, 'The human step "approve-refund" has no outputSchema; declare the fields that the answer fills.'],
    ['a transform', { outputSchema: z.object({ refundDecision: z.string().transform(Number) }) }, `The outputSchema of ${STEP} cannot be written as JSON Schema: a transform or a pipe changes "refundDecision". Walde checks the answer itself, so transforms and dates are not possible; use z.iso.datetime() for a time.`],
    ['a text as its answer', { outputSchema: z.string() }, `The outputSchema of ${STEP} is not an object.`],
    ['no answer', { outputSchema: WaldeInput.none() }, `The outputSchema of ${STEP} is not an object.`],
    ['no channels', { channels: undefined }, "The human step \"approve-refund\" must declare channels = ['whatsapp']."],
    ['an empty list of channels', { channels: [] }, "The human step \"approve-refund\" must declare channels = ['whatsapp']."],
    ['another channel', { channels: ['telegram'] }, "The human step \"approve-refund\" must declare channels = ['whatsapp']."],
    ['a second channel', { channels: ['whatsapp', 'telegram'] }, "The human step \"approve-refund\" must declare channels = ['whatsapp']."],
    ['a channel that is no list', { channels: 'whatsapp' }, "The human step \"approve-refund\" must declare channels = ['whatsapp']."],
  ])('refuses %s, by the file', (_, members, message) => {
    expect(() => read(members)).toThrow(new Error(`${SOURCE}: ${message}`));
  });

  describe('the choices', () => {
    const invalid = (reason: string) => new Error(`${SOURCE}: The human step "approve-refund" has invalid choices: ${reason}. Declare 2 or 3, with labels of 1 to 20 characters that differ.`);

    it.each<[string, unknown, string]>([
      ['a list', ['Approve', 'Reject'], 'they are not an object with a label for each key'],
      ['no object', 'approve', 'they are not an object with a label for each key'],
      ['null', null, 'they are not an object with a label for each key'],
      ['one', { approve: 'Approve' }, 'there is only one'],
      ['four', { a: 'A', b: 'B', c: 'C', d: 'D' }, 'there are 4'],
      ['a key with a capital', { Approve: 'Approve', reject: 'Reject' }, 'the key "Approve" is not 1 to 30 lowercase letters, digits or dashes'],
      ['a key that is too long', { ['a'.repeat(31)]: 'Approve', reject: 'Reject' }, `the key "${'a'.repeat(31)}" is not 1 to 30 lowercase letters, digits or dashes`],
      ['an empty key', { '': 'Approve', reject: 'Reject' }, 'the key "" is not 1 to 30 lowercase letters, digits or dashes'],
      ['a label that is no text', { approve: 1, reject: 'Reject' }, 'the label of "approve" is not a text'],
      ['an empty label', { approve: ' ', reject: 'Reject' }, 'the label of "approve" is empty'],
      ['a label that is too long', { approve: 'Approve', reject: 'Reject it for reasons' }, 'the label of "reject" has 21 characters'],
      ['a star', { approve: '*Approve*', reject: 'Reject' }, 'the label of "approve" contains *'],
      ['an underscore', { approve: 'Go_on', reject: 'Reject' }, 'the label of "approve" contains _'],
      ['a tilde', { approve: 'Approve', reject: '~No' }, 'the label of "reject" contains ~'],
      ['a backtick', { approve: 'Approve', reject: 'No`' }, 'the label of "reject" contains `'],
      ['a line break', { approve: 'Ap\nprove', reject: 'Reject' }, 'the label of "approve" contains a line break or another control character'],
      ['a line separator', { approve: 'Ap\u2028prove', reject: 'Reject' }, 'the label of "approve" contains a line break or another control character'],
      ['two equal labels', { approve: 'Go', reject: 'Go' }, 'the answer "Go" could mean "approve" or "reject"'],
      ['labels that differ in capitals and a full stop', { approve: 'Yes', reject: 'yes.' }, 'the answer "yes." could mean "approve" or "reject"'],
      ['a label that is the key of another', { yes: 'Approve', no: 'Yes' }, 'the answer "Yes" could mean "yes" or "no"'],
    ])('are refused for %s', (_, choices, reason) => {
      expect(() => read({ choices, outputSchema: z.object({ refundDecision: z.string() }) })).toThrow(invalid(reason));
    });

    it('take three, with keys and labels of the longest length, and one that is its own label', () => {
      const choices = { ['a-1'.repeat(10)]: 'x'.repeat(20), no: 'no', later: 'Non lo so ancora' };
      expect(read({ choices, outputSchema: z.object({ refundDecision: z.string() }) }).human.choices).toHaveLength(3);
    });
  });

  describe('the reply', () => {
    const refused = (message: string) => new Error(`${SOURCE}: ${message}`);
    const cannotHold = (field: string, what: string) => refused(`The field "${field}" of ${STEP} cannot hold ${what}.`);

    it.each<[string, unknown, string]>([
      ['nothing', undefined, 'The human step "approve-refund" does not say what fills "refundDecision"; add it to reply.'],
      ['an empty object', {}, 'The human step "approve-refund" does not say what fills "refundDecision"; add it to reply.'],
      ['no object', 'answer', 'The human step "approve-refund" does not say what fills "refundDecision"; add it to reply.'],
      ['a field of nobody', { refundDecision: 'answer', reason: 'answer' }, `The reply of ${STEP} names "reason", which outputSchema does not have.`],
      ['another part', { refundDecision: 'text' }, `The reply of ${STEP} fills "refundDecision" with "text"; use 'answer' or 'files'.`],
      ['a part that is no text', { refundDecision: 1 }, `The reply of ${STEP} fills "refundDecision" with 1; use 'answer' or 'files'.`],
    ])('is refused when it is %s', (_, reply, message) => {
      expect(() => read({ reply })).toThrow(refused(message));
    });

    it('fills an optional field too, which nothing else would ever fill', () => {
      const outputSchema = Decision.extend({ receipts: FileList.optional() });
      expect(() => read({ outputSchema })).toThrow(refused('The human step "approve-refund" does not say what fills "receipts"; add it to reply.'));
    });

    it('does not take the members that every object has for fields', () => {
      const outputSchema = z.object({ toString: z.string() });
      expect(() => read({ outputSchema, reply: {} })).toThrow(refused('The human step "approve-refund" does not say what fills "toString"; add it to reply.'));
      expect(() => read({ reply: { refundDecision: 'answer', constructor: 'answer' } })).toThrow(refused(`The reply of ${STEP} names "constructor", which outputSchema does not have.`));
    });

    it.each<[string, z.ZodType]>([
      ['a number', z.number()],
      ['a list', z.array(z.string())],
      ['a fixed list of words, which the person cannot know', z.enum(['yes', 'no'])],
    ])('refuses a text for %s', (_, schema) => {
      expect(() => readFree(z.object({ comment: schema }), { comment: 'answer' })).toThrow(cannotHold('comment', 'a text'));
    });

    it.each<[string, z.ZodType]>([
      ['a text', z.string()], ['a text of a length', z.string().min(10).max(200)], ['a nullable text', z.string().nullable()], ['an email address', z.email()], ['anything', z.unknown()],
      ['two patterns, which the comparison cannot tell', z.string().regex(/a/).regex(/b/)],
    ])('accepts a text for %s', (_, schema) => {
      expect(readFree(z.object({ comment: schema }), { comment: 'answer' }).human.reply).toEqual({ comment: 'answer' });
    });

    it.each<[string, z.ZodType, string]>([
      ['a list of words without it', z.enum(['approve', 'deny']), 'reject'],
      ['a word', z.literal('reject'), 'approve'],
      ['a boolean', z.boolean(), 'approve'],
      ['a text that is longer', z.string().min(7), 'reject'],
      ['a text that is shorter', z.string().max(6), 'approve'],
      ['a pattern', z.string().regex(/^r/), 'approve'],
    ])('refuses a choice for %s', (_, schema, choice) => {
      expect(() => read({ outputSchema: z.object({ refundDecision: schema }) })).toThrow(cannotHold('refundDecision', `the choice "${choice}"`));
    });

    it('still finds the type of a choice when the schema itself cannot run', () => {
      const outputSchema = z.object({ refundDecision: z.enum(['approve', 'deny']), note: z.string().refine(async () => true) });
      expect(() => read({ outputSchema, reply: { refundDecision: 'answer', note: 'answer' } })).toThrow(cannotHold('refundDecision', 'the choice "reject"'));
    });

    it('does not blame a choice for what the schema says of another field', () => {
      const outputSchema = Decision.extend({ receipts: FileList.min(1) });
      expect(read({ outputSchema, reply: { refundDecision: 'answer', receipts: 'files' } }).human.reply).toEqual({ refundDecision: 'answer', receipts: 'files' });
    });

    it.each<[string, z.ZodType]>([
      ['a text', z.string()],
      ['a list of texts', z.array(z.string())],
      ['a list of files with more members', z.array(z.object({ id: z.string(), sizeBytes: z.number() }))],
      ['one file', z.object({ id: z.string(), name: z.string(), contentType: z.string() })],
    ])('refuses the files for %s', (_, schema) => {
      expect(() => readFree(z.object({ receipts: schema }), { receipts: 'files' })).toThrow(cannotHold('receipts', 'a list of files'));
    });

    it.each<[string, z.ZodType]>([
      ['a list of files', FileList], ['one of at most five', FileList.max(5)], ['a list of their ids', z.array(z.object({ id: z.string() }))], ['an optional one', FileList.optional()],
      ['a strict one', z.array(z.strictObject({ id: z.string(), name: z.string(), contentType: z.string() }))],
    ])('accepts the files for %s', (_, schema) => {
      expect(readFree(z.object({ receipts: schema }), { receipts: 'files' }).human.reply).toEqual({ receipts: 'files' });
    });
  });

  it('refuses a class that cannot be created, such as one that replaces the handler', () => {
    class ApproveRefund extends (stepWith({}) as new () => object) {
      readonly handler = async (): Promise<void> => undefined;
    }
    expect(() => new HumanStepDefinitionReader().fromClass(ApproveRefund as never, FILE)).toThrow(/^dev\/cloud\/src\/steps\/approve-refund\.ts: The human step "approve-refund" cannot be created: /);
  });
});
