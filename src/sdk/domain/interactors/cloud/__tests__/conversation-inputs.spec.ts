import * as path from 'path';

import { expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';
import { WaldeStep } from '@/sdk/domain/entities/workflow/walde-step';
import { WaldeTransition } from '@/sdk/domain/entities/workflow/walde-transition';
import { WaldeWorkflow } from '@/sdk/domain/entities/workflow/walde-workflow';
import { WorkflowDefinitionReader } from '@/sdk/domain/entities/workflow/workflow-definition-reader';
import { CompileWorkflow } from '../compile-workflow';

const FIXTURE = path.resolve(__dirname, '../../../../../__fixtures__/conversation-inputs.json');
/** Read by `npm run test:recognition:manual`, which gives them to a real model. */
const RECOGNITION_INPUTS = path.resolve(__dirname, '../../../../../../../../tools/scripts/recognition/workflow-inputs.json');

const Line = z.object({ product: z.string().meta({ title: 'Product' }), quantity: z.number().int().min(1).default(1).meta({ title: 'Quantity' }) });
const Card = z.object({ kind: z.literal('card'), last4: z.string() });
const Bank = z.object({ kind: z.literal('bank'), iban: z.string(), approved: z.boolean().optional() });

/** What developers write as `input`. */
const INPUTS = {
  plain: z.object({ order: z.string().meta({ title: 'Order' }), copies: z.number().default(3).meta({ title: 'Copies' }) }),
  nested: z.object({ lines: z.array(Line).meta({ title: 'Items' }), address: z.object({ street: z.string() }).optional() }),
  union: z.object({ payment: z.discriminatedUnion('kind', [Card, Bank]).nullable() }),
  record: z.object({ order: z.string(), extras: z.record(z.string(), z.string()).default({}).meta({ title: 'Extras' }) }),
  loose: z.looseObject({ order: z.string() }),
} as const;

const startsAt = (description: string) => z.iso.datetime({ offset: true }).describe(description);

/** The workflows of the recognition set, with the descriptions that the agent reads. */
const RECOGNIZED = {
  'order-pizza': z.object({
    items: z.array(z.object({
      pizza: z.string().min(1).describe('The pizza as the menu names it, such as Margherita.').meta({ title: 'Pizza' }),
      quantity: z.number().int().min(1).describe('How many.').meta({ title: 'Quantity' }),
    })).min(1).meta({ title: 'Items' }),
    deliverAt: startsAt('When the order arrives.').meta({ title: 'Delivery' }),
    address: z.string().min(1).describe('Street, number and town.').meta({ title: 'Address' }),
    note: z.string().optional().describe('A wish for the kitchen.').meta({ title: 'Note' }),
  }),
  'book-table': z.object({
    guests: z.number().int().min(1).describe('How many people come.').meta({ title: 'Guests' }),
    at: startsAt('When they arrive.').meta({ title: 'Time' }),
    wishes: z.string().optional().describe('Such as a high chair, or a table outside.').meta({ title: 'Wishes' }),
  }),
  'private-event': z.object({
    guests: z.number().int().min(10).describe('How many people come.').meta({ title: 'Guests' }),
    date: z.iso.date().describe('The day of the event.').meta({ title: 'Day' }),
    occasion: z.string().min(1).describe('What they celebrate.').meta({ title: 'Occasion' }),
  }),
  refund: z.object({
    orderNumber: z.string().min(1).describe('The number of the order.').meta({ title: 'Order number' }),
    reason: z.string().min(1).describe('Why the customer gets the money back.').meta({ title: 'Reason' }),
  }),
  'return-article': z.object({
    orderNumber: z.string().min(1).describe('The number of the order.').meta({ title: 'Order number' }),
    article: z.string().min(1).describe('What the customer sends back.').meta({ title: 'Article' }),
    wants: z.enum(['exchange', 'money-back']).describe('What the customer gets for it.').meta({ title: 'The customer gets' }),
  }),
  'sales-report': z.object({
    weekStart: z.iso.date().describe('The Monday of the week.').meta({ title: 'Week from' }),
    recipient: z.email().describe('Who gets the report.').meta({ title: 'Recipient' }),
    format: z.enum(['pdf', 'csv']).default('pdf').describe('The kind of file.').meta({ title: 'Format' }),
  }),
} as const;

class Handle {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({});
}

function compiledInputOf(input: z.ZodObject): unknown {
  class RequestWorkflow extends WaldeWorkflow<{ readonly message: string }> {
    static readonly stateSchema = z.looseObject({ message: z.string() });
    readonly steps = { handle: WaldeStep.of(Handle) };
    readonly triggers = [WaldeTrigger.conversation('by-chat', { title: 'Request', description: 'Asks for it.', input: input as never, timeZone: 'Europe/Rome', confirm: true })];

    transitions(steps: typeof this.steps): readonly WaldeTransition<{ readonly message: string }>[] {
      return [WaldeTransition.start(steps.handle), WaldeTransition.from(steps.handle).toEnd()];
    }
  }
  const source = new WorkflowDefinitionReader(() => new Date('2026-12-25T08:00:00.000Z'))
    .fromModule(() => ({ RequestWorkflow }), { filePath: '/work/shop/dev/cloud/src/workflows/request.ts', projectTasks: [{ taskClass: Handle, name: 'handle' }], projectSteps: [], caseCategories: null });
  const compilation = new CompileWorkflow().execute({ source: JSON.parse(JSON.stringify(source)), taskTimeouts: new Map() });
  if (!compilation.ok) {
    throw new Error(compilation.refusal);
  }
  return compilation.workflow.triggers.flatMap((trigger) => (trigger.kind === 'conversation' ? [trigger.input] : []))[0];
}

/** The API checks the values of a request against these schemas. `npx vitest run conversation-inputs -u` writes both files again. */
it.each([
  ['the tests of the API', FIXTURE, INPUTS],
  ['the recognition set', RECOGNITION_INPUTS, RECOGNIZED],
])('compiles the inputs that these read: %s', async (_reader, file, inputs) => {
  const compiled = Object.fromEntries(Object.entries(inputs).map(([name, input]) => [name, compiledInputOf(input)]));
  await expect(`${JSON.stringify(compiled, null, 2)}\n`).toMatchFileSnapshot(file);
});
