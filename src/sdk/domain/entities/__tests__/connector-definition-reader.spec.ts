import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { WaldeConnector, type WaldeAnyConnectorTool, type WaldeConnectorToolDeclaration } from '../connector';
import { ConnectorDefinitionReader, type ConnectorDefinition } from '../connector-definition-reader';
import { WaldeEnv } from '../environment';

const FILE = '/home/anna/shop/dev/cloud/src/connectors/stripe.ts';
const DOCUMENT = '---\nname: stripe\ndescription: Reads prices and refunds payments.\n---\n\nLook the payment up first.\n';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DECLARATION: WaldeConnectorToolDeclaration<any, any> = {
  description: 'Refunds one payment.',
  inputSchema: z.object({ paymentId: z.string() }),
  outputSchema: z.object({ refundId: z.string().default('none') }),
  handler: async () => ({ refundId: 're_1' }),
};

abstract class Base extends WaldeConnector {
  declareTool(change: object = {}): WaldeAnyConnectorTool {
    return this.tool({ ...DECLARATION, ...change });
  }
}

/** The module of `connectors/stripe.ts`, its class with the members given. */
function moduleWith(members: (connector: Base) => Record<string, unknown>): object {
  class Stripe extends Base {
    readonly tools: Record<string, WaldeAnyConnectorTool> = {};
    constructor() {
      super();
      Object.assign(this, members(this));
    }
  }
  return { Stripe };
}

const oneTool = moduleWith((connector) => ({ tools: { refundPayment: connector.declareTool() } }));

function read(moduleNamespace: object, document: string | null = DOCUMENT, filePath: string = FILE): ConnectorDefinition {
  return new ConnectorDefinitionReader().fromModule(moduleNamespace, { filePath, document });
}

function refusalOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    return (error as Error).message;
  }
  throw new Error('nothing was refused');
}

describe('ConnectorDefinitionReader', () => {
  it('reads a connector into its definition', () => {
    const module = moduleWith((connector) => ({
      environment: { STRIPE_SECRET_KEY: WaldeEnv.secret(), STRIPE_ACCOUNT: WaldeEnv.variable().optional() },
      tools: { refundPayment: connector.declareTool(), listPrices: connector.declareTool({ description: 'Lists prices.' }) },
    })) as { Stripe: unknown };

    const definition = read(module);

    expect(definition).toEqual({
      name: 'stripe',
      connectorClass: module.Stripe,
      description: 'Reads prices and refunds payments.',
      instructions: 'Look the payment up first.\n',
      environment: [
        { name: 'STRIPE_ACCOUNT', kind: 'variable', required: false },
        { name: 'STRIPE_SECRET_KEY', kind: 'secret', required: true },
      ],
      tools: [
        expect.objectContaining({ key: 'listPrices', taskName: 'stripe-list-prices', toolName: 'stripe__listPrices' }),
        {
          key: 'refundPayment',
          taskName: 'stripe-refund-payment',
          toolName: 'stripe__refundPayment',
          description: 'Refunds one payment.',
          inputJsonSchema: { type: 'object', properties: { paymentId: { type: 'string' } }, required: ['paymentId'] },
          outputJsonSchema: { type: 'object', properties: { refundId: { type: 'string', default: 'none' } }, required: ['refundId'], additionalProperties: false },
          oncePerStep: false,
          readOnly: false,
          definitionHash: expect.stringMatching(/^[0-9a-f]{64}$/),
          runtime: undefined,
        },
      ],
    });
  });

  it('gives a tool another hash when its instructions change, and the same one otherwise', () => {
    const hashOf = (document: string): string => read(oneTool, document).tools[0].definitionHash;
    expect(hashOf(DOCUMENT)).toBe(hashOf(DOCUMENT));
    expect(hashOf(`${DOCUMENT}An amount is in euros.\n`)).not.toBe(hashOf(DOCUMENT));
  });

  describe('the class of the file', () => {
    const { Stripe } = oneTool as { Stripe: object };
    class Github extends Base {
      readonly tools = {};
    }
    const cases: readonly [string, object][] = [
      ['no class', { value: 1 }],
      ['two classes', { Stripe, Github }],
      ['a class of another name', { Github }],
      ['a default export', { default: Stripe }],
      ['a class exported under another name', { Payments: Stripe }],
    ];
    it.each(cases)('refuses %s', (_case, module) => {
      expect(refusalOf(() => read(module))).toBe('connectors/stripe.ts must export exactly one class that extends WaldeConnector, named Stripe.');
    });
  });

  it('refuses a connector without SKILL.md', () => {
    expect(refusalOf(() => read(oneTool, null))).toBe('The connector "stripe" has no instructions. Write them in connectors/stripe/SKILL.md.');
  });

  it.each([
    ['no header', 'Look it up.', 'the file must start with a header that has "name" and "description", each on one line'],
    ['another name', DOCUMENT.replace('name: stripe', 'name: github'), '"name" is "github"; it must be "stripe", the name of the connector\'s file'],
    ['a long description', DOCUMENT.replace('Reads prices', 'x'.repeat(1025)), '"description" has 1047 characters; the limit is 1024'],
    ['no body', DOCUMENT.replace('Look the payment up first.', ''), 'there are no instructions after the header'],
    ['a long body', `${DOCUMENT}${'x'.repeat(100_000)}`, 'the instructions have 100027 characters; the limit is 100000. Split them'],
  ])('refuses a SKILL.md with %s', (_case, document, rule) => {
    expect(refusalOf(() => read(oneTool, document))).toBe(`connectors/stripe/SKILL.md is not valid: ${rule}.`);
  });

  it.each([
    ['no tool', {}],
    ['a tool written by hand', { refundPayment: { ...DECLARATION } }],
    ['no object', undefined],
  ])('refuses %s', (_case, tools) => {
    expect(refusalOf(() => read(moduleWith(() => ({ tools }))))).toBe('The connector "stripe" must declare at least one tool with this.tool().');
  });

  it.each(['refund_payment', 'RefundPayment', 'refund-payment', '1refund'])('refuses the key %s', (key) => {
    expect(refusalOf(() => read(moduleWith((connector) => ({ tools: { [key]: connector.declareTool() } })))))
      .toBe(`The tool key "${key}" of the connector "stripe" must be in camel case.`);
  });

  it('refuses a name a model cannot accept, and accepts 64 characters', () => {
    const key = (length: number): string => 'a'.repeat(length - 'stripe__'.length);
    const moduleOf = (length: number): object => moduleWith((connector) => ({ tools: { [key(length)]: connector.declareTool() } }));
    expect(refusalOf(() => read(moduleOf(65)))).toBe(`The tool name "stripe__${key(65)}" has 65 characters. A model accepts at most 64.`);
    // 64 characters for the model are 63 for the task, which holds 60.
    expect(refusalOf(() => read(moduleOf(64))))
      .toBe(`The tool "${key(64)}" of the connector "stripe" deploys as the task "stripe-${key(64)}", which has 63 characters. A task name has at most 60.`);
    expect(read(moduleOf(61)).tools[0].taskName).toHaveLength(60);
  });

  it.each([
    ['inputSchema', z.object({ at: z.date() }), /^The inputSchema of stripe\.refundPayment cannot be exported to JSON Schema: .+\.$/],
    ['outputSchema', z.object({ at: z.date() }), /^The outputSchema of stripe\.refundPayment cannot be exported to JSON Schema: .+\.$/],
    ['inputSchema', z.string(), /^The inputSchema of stripe\.refundPayment cannot be exported to JSON Schema: it must describe an object\.$/],
    ['outputSchema', z.array(z.string()), /^The outputSchema of stripe\.refundPayment cannot be exported to JSON Schema: it must describe an object\.$/],
    ['inputSchema', { safeParse: () => ({ success: true }) }, /it has no JSON Schema export\. Use zod 4\.2\.0 or later\.$/],
    ['inputSchema', z.object({ text: z.string().describe('x'.repeat(65_536)) }), /it is \d+ bytes; the limit is 65536\.$/],
  ])('refuses an %s that is not a complete object', (member, schema, message) => {
    expect(refusalOf(() => read(moduleWith((connector) => ({ tools: { refundPayment: connector.declareTool({ [member]: schema }) } }))))).toMatch(message);
  });

  it.each(['', '   ', 'x'.repeat(4001), 12])('refuses a description that is not 1 to 4000 characters', (description) => {
    expect(refusalOf(() => read(moduleWith((connector) => ({ tools: { refundPayment: connector.declareTool({ description }) } })))))
      .toBe('The description of stripe.refundPayment must have 1 to 4000 characters.');
  });

  it('refuses a tool without a handler', () => {
    expect(refusalOf(() => read(moduleWith((connector) => ({ tools: { refundPayment: connector.declareTool({ handler: undefined }) } })))))
      .toBe('The tool stripe.refundPayment has no handler.');
  });

  describe('the flags of a tool', () => {
    const readTool = (change: object) => read(moduleWith((connector) => ({ tools: { refundPayment: connector.declareTool(change) } }))).tools[0];

    it.each([
      ['no flag', {}, false, false],
      ['flags that are false', { oncePerStep: false, readOnly: false }, false, false],
      ['a tool that runs once per step', { oncePerStep: true }, true, false],
      ['a tool that only reads', { readOnly: true }, false, true],
    ])('reads %s', (_case, change, oncePerStep, readOnly) => {
      expect(readTool(change)).toMatchObject({ oncePerStep, readOnly });
    });

    it('gives a tool another hash with each of them', () => {
      expect(new Set([{}, { oncePerStep: true }, { readOnly: true }].map((change) => readTool(change).definitionHash)).size).toBe(3);
    });

    it('refuses both together', () => {
      expect(refusalOf(() => readTool({ oncePerStep: true, readOnly: true })))
        .toBe('The tool stripe.refundPayment declares both oncePerStep and readOnly. A tool that only reads can run again.');
    });

    it.each(['oncePerStep', 'readOnly'])('refuses %s that is no boolean', (member) => {
      for (const value of ['true', 1, null]) {
        expect(refusalOf(() => readTool({ [member]: value }))).toBe(`The member ${member} of the tool stripe.refundPayment must be true or false.`);
      }
    });
  });

  it('refuses permissions', () => {
    expect(refusalOf(() => read(moduleWith((connector) => ({ permissions: [], tools: { refundPayment: connector.declareTool() } })))))
      .toBe('The connector "stripe" declares permissions. A connector\'s tool reaches its external service only. Read the site\'s data in a WaldeTool.');
  });

  it('names the connector whose class cannot be created', () => {
    expect(refusalOf(() => read(moduleWith(() => {
      throw new Error('no such client');
    })))).toBe('The connector "stripe" cannot be created: no such client.');
  });
});
