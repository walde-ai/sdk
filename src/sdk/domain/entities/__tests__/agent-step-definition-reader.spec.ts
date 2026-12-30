import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { AgentStepDefinitionReader } from '../agent-step-definition-reader';
import { WaldeInput } from '../task-input';
import { WaldeTool } from '../tool';
import { GetOrder, PROJECT_PROFILES, PROJECT_TOOLS, Support, profileClassWith, stepClassWith } from './agent-fixtures';
import { WaldeUser } from '../auth/walde-user';
import { WaldeInbox } from '../inbox';
import { Stripe } from './connector-fixtures';

const FILE = '/home/anna/shop/dev/cloud/src/steps/classify.ts';
const SOURCE = 'dev/cloud/src/steps/classify.ts';
const sources = { filePath: FILE, projectTools: PROJECT_TOOLS, projectProfiles: PROJECT_PROFILES };

const read = (members: object) => new AgentStepDefinitionReader().fromModule({ Classify: stepClassWith(members) }, sources);

class OrderAssistant extends Support {}
class Unlisted extends WaldeTool<unknown, string> {
  readonly description = 'Unlisted.';
  readonly inputSchema = z.object({});
  readonly outputSchema = z.string();
  async handler(): Promise<string> {
    return '';
  }
}

describe('AgentStepDefinitionReader', () => {
  it('answers the step as data, with the profile and the agent it runs', () => {
    expect(read({ tools: [GetOrder] })).toEqual({
      name: 'classify',
      stepClass: expect.any(Function),
      profile: 'support-chat',
      agent: 'support',
      goal: 'Classify the request.',
      tools: [{ toolClass: GetOrder, toolName: 'get_order', isRequired: true }],
      notes: [],
      fileViewing: [],
      connectors: [],
      inputJsonSchema: expect.objectContaining({ type: 'object', required: ['message'] }),
      outputJsonSchema: expect.objectContaining({ type: 'object', required: ['kind'] }),
    });
  });

  it('has no tools and no uses of connectors of its own when it names none', () => {
    expect(read({})).toMatchObject({ tools: [], connectors: [] });
  });

  it('keeps its uses of connectors as they are declared', () => {
    const use = Stripe.use().allow('refundPayment');
    expect(read({ connectors: [use] }).connectors).toEqual([use]);
  });

  describe('a note for a field of its input (#2041)', () => {
    const user = z.object({ scope: z.literal('walde'), userId: z.string() });
    const readFor = (field: string, fields: z.ZodRawShape) => read({ tools: [WaldeInbox.note({ to: WaldeUser.fromInput(field) })], inputSchema: z.object({ message: z.string(), amount: z.number(), ...fields }) });

    it.each([
      ['a text', z.string()], ['an address', z.email()], ['one of some texts', z.enum(['anna@example.com', 'luca@example.com'])], ['a user by the id', user], ['either', z.union([z.string(), user])],
    ])('takes %s', (_case, ownerEmail) => {
      expect(readFor('ownerEmail', { ownerEmail }).notes).toEqual([{ kind: 'input', field: 'ownerEmail' }]);
    });

    it('needs the field, and names the ones that can name a user', () => {
      expect(() => readFor('ownerMail', { ownerEmail: z.string(), copy: z.string().optional() })).toThrow(new Error(
        `${SOURCE}: WaldeUser.fromInput("ownerMail") names no field of the input of step "classify". The fields that can name a user are: message, ownerEmail.`,
      ));
      expect(() => read({ tools: [WaldeInbox.note({ to: WaldeUser.fromInput('owner') })], inputSchema: z.object({ amount: z.number() }) })).toThrow('No field of it can name a user.');
    });

    it.each([
      ['optional', z.string().optional()], ['with a default', z.string().default('anna@example.com')], ['nullable', z.string().nullable()], ['a number', z.number()],
      ['a list', z.array(z.string())], ['open', z.unknown()], ['a user of a pool', z.object({ scope: z.literal('site'), userId: z.string() })], ['a user without an id', z.object({ scope: z.literal('walde'), userId: z.string().optional() })],
    ])('refuses a field that is %s', (_case, ownerEmail) => {
      expect(() => readFor('ownerEmail', { ownerEmail })).toThrow(new Error(
        `${SOURCE}: the input field "ownerEmail" of step "classify" must be a required text, or a required object { scope: 'walde', userId }.`,
      ));
    });
  });

  it('exports the output schema on its input side, which is what the model writes', () => {
    const { outputJsonSchema } = read({ outputSchema: z.object({ kind: z.string().default('order'), at: z.string().transform((text) => text.length) }) });
    expect(outputJsonSchema).toMatchObject({ required: ['at'], properties: { at: { type: 'string' } } });
  });

  it('accepts an input schema that JSON Schema cannot express completely', () => {
    expect(read({ inputSchema: z.object({ at: z.date() }) }).inputJsonSchema).toMatchObject({ type: 'object' });
  });

  it('accepts a refinement of the object, a pipe to another object, and an object without fields', () => {
    const inputSchema = z.object({ id: z.string() }).refine(({ id }) => id !== '');
    const outputSchema = z.object({ id: z.string() }).transform(({ id }) => ({ key: id })).pipe(z.object({ key: z.string() }));
    expect(read({ inputSchema, outputSchema })).toMatchObject({ inputJsonSchema: { required: ['id'] }, outputJsonSchema: { required: ['id'] } });
    expect(read({ inputSchema: z.object({}) }).inputJsonSchema).toMatchObject({ type: 'object' });
  });

  it('accepts a goal of 20,000 characters', () => {
    expect(read({ goal: 'g'.repeat(20_000) }).goal).toHaveLength(20_000);
  });

  it.each([
    ['a profile that is an agent', { agent: OrderAssistant }, '"agent" of step "classify" must be a class that extends WaldeAgentProfile. "OrderAssistant" is an agent; name one of its profiles.'],
    ['no profile', { agent: undefined }, '"agent" of step "classify" must be a class that extends WaldeAgentProfile.'],
    ['a profile of no file', { agent: profileClassWith({}, 'Other') }, '"agent" of step "classify" is the class "Other", which no file of dev/cloud/src/agents exports.'],
    ['no goal', { goal: undefined }, '"goal" of step "classify" must have 1 to 20000 characters.'],
    ['a blank goal', { goal: ' ' }, '"goal" of step "classify" must have 1 to 20000 characters.'],
    ['a goal of 20,001 characters', { goal: 'g'.repeat(20_001) }, '"goal" of step "classify" must have 1 to 20000 characters.'],
    ['an input that is no object', { inputSchema: z.string() }, '"inputSchema" of step "classify" must describe an object.'],
    ['an output that is no object', { outputSchema: z.array(z.string()) }, '"outputSchema" of step "classify" must describe an object.'],
    ['an input that a transform turns into something else', { inputSchema: z.object({ id: z.string() }).transform(({ id }) => id) }, '"inputSchema" of step "classify" must be a z.object({...}) also once it has parsed a value. Transform its fields, not the object.'],
    ['an output that a transform turns into something else', { outputSchema: z.object({ id: z.string() }).transform(({ id }) => id) }, '"outputSchema" of step "classify" must be a z.object({...}) also once it has parsed a value. Transform its fields, not the object.'],
    ['an input without named fields', { inputSchema: z.record(z.string(), z.string()) }, '"inputSchema" of step "classify" must be a z.object({...}), which names its fields.'],
    ['an output without named fields', { outputSchema: z.record(z.string(), z.string()) }, '"outputSchema" of step "classify" must be a z.object({...}), which names its fields.'],
    ['WaldeInput.none()', { inputSchema: WaldeInput.none() }, '"inputSchema" of step "classify" is WaldeInput.none(). An agent step needs an object: use z.object({...}).'],
    ['WaldeInput.rawRequest()', { inputSchema: WaldeInput.rawRequest() }, '"inputSchema" of step "classify" is WaldeInput.rawRequest(). An agent step needs an object: use z.object({...}).'],
    ['no input schema', { inputSchema: undefined }, '"inputSchema" of step "classify" has no JSON Schema export. Use zod 4.2.0 or later.'],
    ['a schema of an older library', { outputSchema: { safeParse: () => ({ success: true }) } }, '"outputSchema" of step "classify" has no JSON Schema export. Use zod 4.2.0 or later.'],
    ['an output without a complete export', { outputSchema: z.object({ at: z.date() }) }, '"outputSchema" of step "classify" cannot be exported completely to JSON Schema: Date cannot be represented in JSON Schema.'],
    ['tools that are no tools', { tools: [Support] }, '"tools" of step "classify" must list classes that extend WaldeTool.'],
    ['a tool of no file', { tools: [Unlisted] }, '"tools" of step "classify" lists the class "Unlisted", which no file of dev/cloud/src/tools exports.'],
    ['a connector class without use()', { connectors: [Stripe] }, '"connectors" of step "classify" must list uses of connectors, such as Stripe.use().allow(\'listPrices\').'],
  ])('refuses %s', (_case, members, message) => {
    expect(() => read(members)).toThrow(new Error(`${SOURCE}: ${message}`));
  });

  it('refuses an output schema over the limit of a tool', () => {
    const outputSchema = z.object({ kind: z.string().describe('d'.repeat(70_000)) });
    expect(() => read({ outputSchema })).toThrow(/"outputSchema" of step "classify" is \d+ bytes as JSON Schema; the limit is 65536\.$/);
  });

  it.each([`${'a'.repeat(50)}.ts`, `${'a'.repeat(70)}.ts`, 'classifyIt.ts', '-classify.ts'])('refuses the file name %s', (fileName) => {
    expect(() => new AgentStepDefinitionReader().fromModule({ Classify: stepClassWith({}) }, { ...sources, filePath: `/shop/dev/cloud/src/steps/${fileName}` }))
      .toThrow(new Error(`dev/cloud/src/steps/${fileName}: an agent step's name has 1 to 49 lowercase letters, digits or inner dashes.`));
  });

  it('accepts a name of 49 characters', () => {
    const name = 'a'.repeat(49);
    const className = `A${'a'.repeat(48)}`;
    const filePath = `/shop/dev/cloud/src/steps/${name}.ts`;
    expect(new AgentStepDefinitionReader().fromModule({ [className]: stepClassWith({}, className) }, { ...sources, filePath }).name).toBe(name);
  });

  it('says which step cannot be created', () => {
    class Classify extends stepClassWith({}) {
      constructor() {
        super();
        throw new Error('no key');
      }
    }
    expect(() => new AgentStepDefinitionReader().fromModule({ Classify }, sources)).toThrow(new Error(`${SOURCE}: step "classify" cannot be created: no key`));
  });
});
