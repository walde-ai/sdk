import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  GetOrder, ReadSheet, PROJECT_SKILLS, PROJECT_TOOLS, RecordRefund, Support, SupportChat, agentClassWith, profileClassWith, stepClassWith,
} from '@/sdk/domain/entities/__tests__/agent-fixtures';
import { WaldeParam } from '@/sdk/domain/entities/param-limit';
import { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import { WaldeHub, WaldeWhatsApp } from '@/sdk/domain/entities/channel-connectors';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeRuntime } from '@/sdk/domain/entities/task-runtime-declaration';
import { WaldeCallbackStep } from '@/sdk/domain/entities/workflow/walde-callback-step';
import { type WaldeHumanQuestion, WaldeHumanStep } from '@/sdk/domain/entities/workflow/walde-human-step';
import { Billing, PROJECT_CONNECTORS, Stripe, labelsOf } from '@/sdk/domain/entities/__tests__/connector-fixtures';

import type { CloudAgentStepInput } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

import { WaldeFileView } from '@/sdk/domain/entities/file-view';
import { WaldeInbox } from '@/sdk/domain/entities/inbox';

import { readStepsModule } from '../read-steps-module';

const CLOUD = '/shop/dev/cloud/src';

/** What the CLI of the push says that it writes in the manifest. */
interface PushingCli {
  readonly pushesNotes?: boolean;
  readonly pushesModelNeeds?: boolean;
  readonly pushesVoices?: boolean;
  readonly carriesConversations?: boolean;
}

function read(
  moduleNamespace: object, agents: Record<string, object> = { support: { Support }, 'support-chat': { SupportChat } }, agentStepInput?: CloudAgentStepInput,
  { pushesNotes, pushesModelNeeds, pushesVoices, carriesConversations }: PushingCli = { pushesNotes: true, pushesModelNeeds: true, pushesVoices: true, carriesConversations: true },
) {
  const failures: string[] = [];
  const answer = readStepsModule({
    files: [{ moduleNamespace, filePath: `${CLOUD}/steps/classify.ts` }],
    agentFiles: Object.entries(agents).map(([name, namespace]) => ({ moduleNamespace: namespace, filePath: `${CLOUD}/agents/${name}.ts` })),
    projectTools: PROJECT_TOOLS,
    projectSkills: PROJECT_SKILLS,
    projectConnectors: PROJECT_CONNECTORS,
    pushesNotes,
    pushesModelNeeds,
    pushesVoices,
    carriesConversations,
    ...(agentStepInput === undefined ? {} : { agentStepInput }),
    report: (_filePath, error) => failures.push((error as Error).message),
  });
  return { ...answer, failures };
}

const Ask = class Classify extends WaldeCallbackStep<{ sku: string }, { price: number }> {
  readonly inputSchema = z.object({ sku: z.string() });
  readonly outputSchema = z.object({ price: z.number(), currency: z.string().default('EUR') });
  readonly runtime = WaldeRuntime.dedicated({ timeout: '20s' });

  async send(): Promise<void> {}
};

/** In a scope of its own, because the compiler of the tests renames the second class of a name in one module. */
const askOwnerClass = () => class Classify extends WaldeHumanStep<{ message: string }, { category: 'order' | 'other' }> {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ category: z.enum(['order', 'other']) });
  readonly channels = ['whatsapp'] as const;
  readonly choices = { order: 'An order', other: 'Something else' };
  readonly reply = { category: 'answer' } as const;
  readonly runtime = WaldeRuntime.dedicated({ timeout: '20s' });

  async ask({ message }: { message: string }): Promise<WaldeHumanQuestion> {
    return { to: WaldeUser.email('anna@pizzeria.example'), text: message };
  }
};
const AskOwner = askOwnerClass();

class DailyDigest extends WaldeTask<undefined, void> {
  readonly inputSchema = WaldeInput.none();

  async handler(): Promise<void> {}
}

describe('readStepsModule', () => {
  it('answers a callback step as the task that runs it, and its class with what the other system has to send', () => {
    const { agentSteps, callbackSteps, humanSteps, classes, failures } = read({ Classify: Ask });
    expect({ agentSteps, humanSteps, failures }).toEqual({ agentSteps: [], humanSteps: [], failures: [] });
    expect(JSON.parse(JSON.stringify(callbackSteps))).toEqual([{
      task: expect.objectContaining({ name: 'classify', kind: 'callback', triggers: [], runtime: expect.objectContaining({ kind: 'dedicated', timeoutSeconds: 20 }) }),
      filePath: `${CLOUD}/steps/classify.ts`,
    }]);
    expect(classes).toEqual([{
      kind: 'callback',
      stepClass: Ask,
      name: 'classify',
      outputSchema: { type: 'object', properties: { price: { type: 'number' }, currency: { type: 'string', default: 'EUR' } }, required: ['price'] },
    }]);
  });

  it('answers a human step as the task that asks, and its class with how it asks and what the reply fills', () => {
    const { agentSteps, callbackSteps, humanSteps, classes, failures } = read({ Classify: AskOwner });
    expect({ agentSteps, callbackSteps, failures }).toEqual({ agentSteps: [], callbackSteps: [], failures: [] });
    expect(JSON.parse(JSON.stringify(humanSteps))).toEqual([{
      task: expect.objectContaining({ name: 'classify', kind: 'human', triggers: [], runtime: expect.objectContaining({ kind: 'dedicated', timeoutSeconds: 20 }) }),
      filePath: `${CLOUD}/steps/classify.ts`,
    }]);
    expect(classes).toEqual([{
      kind: 'human',
      stepClass: AskOwner,
      name: 'classify',
      human: {
        outputSchema: { type: 'object', properties: { category: { type: 'string', enum: ['order', 'other'] } }, required: ['category'] },
        channels: ['whatsapp'],
        choices: [{ key: 'order', label: 'An order' }, { key: 'other', label: 'Something else' }],
        reply: { category: 'answer' },
      },
    }]);
  });

  it('answers a step as plain data with what its agent has for it, and its class for the workflows', () => {
    const agentClass = agentClassWith({}, 'Support');
    const profileClass = profileClassWith({ agent: agentClass });
    const Classify = stepClassWith({ agent: profileClass, tools: [GetOrder] });
    const { agentSteps, classes, failures } = read({ Classify }, { support: { Support: agentClass }, 'support-chat': { SupportChat: profileClass } });
    expect(failures).toEqual([]);
    expect(JSON.parse(JSON.stringify(agentSteps))).toEqual([{
      name: 'classify',
      profile: 'support-chat',
      agent: 'support',
      goal: 'Classify the request.',
      tools: [{ toolName: 'get_order', source: { kind: 'step', name: 'classify' } }],
      note: null,
      permissions: [{ kind: 'store', name: 'orders', capabilities: ['read'] }],
      connectors: [],
      conversation: null,
      inputJsonSchema: expect.objectContaining({ type: 'object' }),
      outputJsonSchema: expect.objectContaining({ type: 'object' }),
      filePath: `${CLOUD}/steps/classify.ts`,
      className: 'Classify',
    }]);
    expect(classes).toEqual([{ kind: 'agent', stepClass: Classify, name: 'classify' }]);
  });

  it('says who receives the notes of a step, by its own list or by that of its agent, and refuses them for a CLI that would not push them', () => {
    const readWith = (ofAgent: readonly object[], ofStep: readonly object[], cli?: PushingCli) => {
      const agentClass = agentClassWith({ tools: ofAgent }, 'Support');
      const profileClass = profileClassWith({ agent: agentClass });
      const agents = { support: { Support: agentClass }, 'support-chat': { SupportChat: profileClass } };
      return read({ Classify: stepClassWith({ agent: profileClass, tools: ofStep }) }, agents, undefined, cli);
    };
    const note = WaldeInbox.note({ to: WaldeUser.root() });
    expect(readWith([note], []).agentSteps[0]!.note).toEqual({ recipient: { kind: 'root' }, source: { kind: 'own' } });
    const { note: own, ...step } = readWith([], [note]).agentSteps[0]!;
    expect(own).toEqual({ recipient: { kind: 'root' }, source: { kind: 'step', name: 'classify' } });
    expect(step).not.toHaveProperty('notes');
    expect(readWith([], [note], {}).failures).toEqual(['The agent "support" leaves notes, which this version of the Walde CLI does not know. Update the CLI.']);
  });

  it('says what a step adds to the needs of its agent, and refuses the needs for a CLI that would not push them', () => {
    const step = { Classify: stepClassWith({ tools: [ReadSheet, WaldeFileView.images()] }) };
    const { agentSteps: [answered] } = read(step);
    expect(answered).not.toHaveProperty('fileViewing');
    expect(answered!.modelNeeds).toEqual([{ tool: 'read_sheet', needs: ['images'], required: true, step: 'classify' }, { tool: null, needs: ['images'], required: true, step: 'classify' }]);
    expect(read(step, undefined, undefined, { pushesNotes: true, carriesConversations: true }).failures)
      .toEqual(['The agent "support" says what it needs of its model, which this version of the Walde CLI does not know. Update the CLI.']);
  });

  it('reads a step whose profile declares a voice', () => {
    const agent = profileClassWith({ voice: { speaker: 'masculine' } });
    expect(read({ Classify: stepClassWith({ agent }) }, { support: { Support }, 'support-chat': { SupportChat: agent } }))
      .toMatchObject({ failures: [], agentSteps: [{ name: 'classify', profile: 'support-chat' }] });
  });

  describe('the person that an agent talks with', () => {
    const to = WaldeUser.fromInput('ownerEmail');
    const readWith = (ofAgent: readonly object[], ofStep: readonly object[], cli?: PushingCli) => {
      const agentClass = agentClassWith({ connectors: ofAgent }, 'Support');
      const profileClass = profileClassWith({ agent: agentClass });
      const step = stepClassWith({ agent: profileClass, connectors: ofStep, inputSchema: z.object({ ownerEmail: z.string() }) });
      return read({ Classify: step }, { support: { Support: agentClass }, 'support-chat': { SupportChat: profileClass } }, undefined, cli);
    };

    it('is no tool of a connector', () => {
      const { agentSteps, classes, failures } = readWith([Stripe.use().allow('listPrices')], [WaldeWhatsApp.use({ warmFor: '5m' }).allow('message', { to })]);
      expect(failures).toEqual([]);
      expect(classes).toMatchObject([{ name: 'classify', hasConversation: true }]);
      expect(labelsOf(agentSteps[0].connectors)).toEqual(['stripe.listPrices']);
      expect(agentSteps[0].conversation).toEqual({ channel: 'whatsapp', recipient: { kind: 'input', field: 'ownerEmail' }, warmSeconds: 300 });
    });

    it('can stand on the agent', () => {
      expect(readWith([WaldeHub.use().allow('message', { to })], []).agentSteps[0]).toMatchObject({ connectors: [], conversation: { channel: 'hub' } });
    });

    it('is refused by a CLI that would push the step without it', () => {
      expect(readWith([], [WaldeHub.use().allow('message', { to })], {})).toMatchObject({
        agentSteps: [], failures: ['dev/cloud/src/steps/classify.ts: step "classify" talks with a person, which this version of the Walde CLI does not know. Update the CLI.'],
      });
    });
  });

  describe('the tools of connectors', () => {
    const readWith = (ofAgent: readonly object[], ofStep: readonly object[]) => {
      const agentClass = agentClassWith({ connectors: ofAgent }, 'Support');
      const profileClass = profileClassWith({ agent: agentClass });
      return read({ Classify: stepClassWith({ agent: profileClass, connectors: ofStep }) }, { support: { Support: agentClass }, 'support-chat': { SupportChat: profileClass } });
    };

    it('of a step are those of its agent and its own', () => {
      const { agentSteps, failures } = readWith([Stripe.use().allow('listPrices')], [Stripe.use().allow('refundPayment')]);
      expect(failures).toEqual([]);
      expect(labelsOf(agentSteps[0].connectors)).toEqual(['stripe.listPrices', 'stripe.refundPayment']);
    });

    it('are refused when the agent and the step allow the same one', () => {
      expect(readWith([Stripe.use().allow('refundPayment')], [Stripe.use().allow('refundPayment')])).toMatchObject({
        agentSteps: [],
        failures: ['The tool stripe.refundPayment is allowed by the agent "support" and by the step "classify", which runs it. Keep one of the two.'],
      });
    });
  });

  it('compares the bound values of the agent and of the step with the input of each step that runs the agent', () => {
    const agentClass = agentClassWith({ connectors: [Billing.use().allow('refund', { reference: WaldeParam.fixed(WaldeParam.bound('paymentId')) })] }, 'Support');
    const profileClass = profileClassWith({ agent: agentClass });
    const readStep = (members: object) => (
      read({ Classify: stepClassWith({ agent: profileClass, ...members }) }, { support: { Support: agentClass }, 'support-chat': { SupportChat: profileClass } })
    );
    const { agentSteps, failures } = readStep({ inputSchema: z.object({ paymentId: z.string() }) });
    expect(failures).toEqual([]);
    expect(agentSteps[0].connectors).toMatchObject([{ limits: [{ operands: { value: { kind: 'bound', name: 'paymentId', allowAgentValue: false } } }] }]);

    expect(readStep({ inputSchema: z.object({ order: z.string() }) })).toMatchObject({
      agentSteps: [], failures: ['The step "classify" has no input field "paymentId", which the limit on "reference" of billing.refund needs.'],
    });
  });

  describe('an input of a step', () => {
    const checkOf = (inputSchema: object, input: unknown) => {
      const agentClass = agentClassWith({}, 'Support');
      const profileClass = profileClassWith({ agent: agentClass });
      const { agentSteps, failures } = read(
        { Classify: stepClassWith({ agent: profileClass, inputSchema }) },
        { support: { Support: agentClass }, 'support-chat': { SupportChat: profileClass } },
        { step: 'classify', input },
      );
      return { check: agentSteps[0]?.inputCheck, failures };
    };
    const text = z.object({ message: z.string() });

    it('has at most 200,000 characters as JSON', () => {
      const messageOf = (length: number) => ({ message: 'a'.repeat(length - '{"message":""}'.length) });
      expect(checkOf(text, messageOf(200_000))).toMatchObject({ check: { kind: 'valid' }, failures: [] });
      expect(checkOf(text, messageOf(200_001))).toEqual({ check: { kind: 'invalid', text: 'it has 200001 characters as JSON; the limit is 200000.' }, failures: [] });
    });

    it.each([
      ['is asynchronous', z.object({ message: z.string().refine(async () => true) }), 'The schema has an asynchronous refinement or transform, and the schemas of an agent step are synchronous.'],
      ['throws', z.object({ message: z.string().refine(() => { throw new Error('no table'); }) }), 'The schema threw: no table'],
      ['makes what JSON cannot carry', z.object({ message: z.string().transform(() => BigInt(1)) }), 'The schema made a value that JSON cannot carry: Do not know how to serialize a BigInt'],
    ])('names the file of a step whose schema %s', (_label, schema, reason) => {
      expect(checkOf(schema, { message: 'a' })).toEqual({
        check: undefined, failures: [`dev/cloud/src/steps/classify.ts: "inputSchema" of step "classify" cannot read the input. ${reason}`],
      });
    });
  });

  it.each([
    ['no step class', { helper: 1 }, 'dev/cloud/src/steps/classify.ts: The file exports no class that extends WaldeAgentStep, WaldeCallbackStep or WaldeHumanStep.'],
    ['a task', { Classify: DailyDigest }, 'dev/cloud/src/steps/classify.ts exports a task; move it to dev/cloud/src/tasks.'],
    ['a task beside a step', { Classify: Ask, DailyDigest }, 'dev/cloud/src/steps/classify.ts exports a task; move it to dev/cloud/src/tasks.'],
    ['two kinds of step', { Classify: Ask, Agent: stepClassWith({}) },
      'dev/cloud/src/steps/classify.ts: The file exports 2 classes that extend WaldeAgentStep, WaldeCallbackStep or WaldeHumanStep ("Classify", "Classify"); export exactly one.'],
    ['a human step and a callback step', { Classify: Ask, AskOwner },
      'dev/cloud/src/steps/classify.ts: The file exports 2 classes that extend WaldeAgentStep, WaldeCallbackStep or WaldeHumanStep ("Classify", "Classify"); export exactly one.'],
    ['a human step that breaks a rule', { Classify: class Classify extends AskOwner { override readonly choices = { order: 'An order' } as never; } },
      'dev/cloud/src/steps/classify.ts: The human step "classify" has invalid choices: there is only one. Declare 2 or 3, with labels of 1 to 20 characters that differ.'],
    ['a callback step that breaks a rule', { Classify: class Classify extends Ask { readonly triggers = ['daily'] as never; } },
      'dev/cloud/src/steps/classify.ts: The callback step "classify" declares triggers; only a workflow can run it.'],
    ['a tool of a skill of the agent', { Classify: stepClassWith({ tools: [RecordRefund] }) },
      'Step "classify" and agent "support" both have a tool named "record_refund": one from the step, one from the agent\'s skill "refunds". Keep one.'],
  ])('reports a file with %s, and goes on', (_case, moduleNamespace, message) => {
    expect(read(moduleNamespace)).toEqual({ agentSteps: [], callbackSteps: [], humanSteps: [], classes: [], failures: [message] });
  });
});
