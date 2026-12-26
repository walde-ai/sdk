import { describe, expect, it } from 'vitest';

import type { ConnectorEntry } from '@/sdk/domain/entities/connector-use';
import { WaldeParam, ruleOfLimit } from '@/sdk/domain/entities/param-limit';
import type { CompiledWorkflow, CompiledWorkflowStep } from '@/sdk/domain/entities/workflow/compiled-workflow';

import { type BoundValueSources, checkBoundValueSources } from '../check-bound-value-sources';

const entries = (options?: { readonly allowAgentValue: boolean }): readonly ConnectorEntry[] => [{
  connector: 'stripe', tool: 'refundPayment', limits: [{ parameter: 'paymentId', ...ruleOfLimit(WaldeParam.fixed(WaldeParam.bound('payment', options))) }],
}];
const LITERAL: readonly ConnectorEntry[] = [{ connector: 'stripe', tool: 'refundPayment', limits: [{ parameter: 'paymentId', ...ruleOfLimit(WaldeParam.fixed('pi_1')) }] }];
const CHAT = { name: 'Support', description: 'Helps.', handle: 'support' };

type Placed = Pick<CompiledWorkflowStep, 'key' | 'kind' | 'writes'> & { readonly task: string };

const workflowOf = (...steps: readonly Placed[]): CompiledWorkflow => (
  { name: 'handle-request', steps: steps.map((step) => ({ reads: [], routes: [], ...step, task: { name: step.task } })) } as unknown as CompiledWorkflow
);
const GIVE_BACK: Placed = { key: 'giveBack', kind: 'agent', task: 'walde-step-refund', writes: ['refundId'] };
const CLASSIFY: Placed = { key: 'classify', kind: 'agent', task: 'walde-step-classify', writes: ['kind', 'payment'] };

function check(sources: Partial<BoundValueSources>): void {
  checkBoundValueSources({ agents: [], profiles: [], steps: [], workflows: [], ...sources });
}

describe('checkBoundValueSources', () => {
  it('refuses a chat with an agent that needs a value, because no chat receives one yet', () => {
    const agents = [{ name: 'support', connectors: entries({ allowAgentValue: true }) }];
    expect(() => check({ agents, profiles: [{ name: 'support-chat', agent: 'support', chat: CHAT }] })).toThrow(new Error(
      'The cloud code cannot be pushed. The limit on "paymentId" of stripe.refundPayment takes the bound value "payment", and the profile "support-chat" offers a chat with the agent "support". '
      + 'A chat cannot receive a bound value yet. Allow the tool in a step, or write the value into the limit.',
    ));
    expect(() => check({ agents, profiles: [{ name: 'support-steps', agent: 'support', chat: null }] })).not.toThrow();
    expect(() => check({ agents: [{ name: 'support', connectors: LITERAL }], profiles: [{ name: 'support-chat', agent: 'support', chat: CHAT }] })).not.toThrow();
  });

  const steps = [{ name: 'refund', connectors: entries() }];
  const written = (step: string): Error => new Error(
    `The cloud code cannot be pushed. The limit on "paymentId" of stripe.refundPayment takes the value "payment", which the agent step "${step}" writes in the workflow "handle-request". `
    + 'A model would choose its own limit. Let a code step or a person write the field. '
    + "If a model may choose it here, say so with WaldeParam.bound('payment', { allowAgentValue: true }).",
  );

  it('accepts a value that no agent step writes, and never asks for the option then', () => {
    expect(() => check({ steps, workflows: [workflowOf(GIVE_BACK)] })).not.toThrow();
    expect(() => check({ steps, workflows: [workflowOf({ key: 'load', kind: 'task', task: 'load-payment', writes: ['payment'] }, { ...CLASSIFY, writes: ['kind'] }, GIVE_BACK)] })).not.toThrow();
  });

  it.each<[string, readonly Placed[], string]>([
    ['before it', [CLASSIFY, GIVE_BACK], 'classify'],
    ['after it, because a transition can lead back', [GIVE_BACK, CLASSIFY], 'classify'],
    ['that is the step itself', [{ ...GIVE_BACK, writes: ['payment'] }], 'giveBack'],
  ])('refuses a value that an agent step writes %s, and names the step', (_name, placed, writer) => {
    expect(() => check({ steps, workflows: [workflowOf(...placed)] })).toThrow(written(writer));
  });

  it('refuses a value of the items that an agent collects in a loop, and names the list', () => {
    const collecting = { ...CLASSIFY, writes: [], forEach: { path: ['orders'], collect: { field: 'payments', fields: ['payment'] } } };
    const refunding = { ...GIVE_BACK, writes: [], reads: [{ field: 'payment', required: true, source: 'item-field' }], forEach: { path: ['payments'], collect: null } };
    expect(() => check({ steps, workflows: [workflowOf(collecting, refunding)] })).toThrow(new Error(
      'The cloud code cannot be pushed. The limit on "paymentId" of stripe.refundPayment takes the value "payment" of each item of "payments", which the agent step "classify" writes in the workflow "handle-request". '
      + 'A model would choose its own limit. Let a code step or a person write the field. '
      + "If a model may choose it here, say so with WaldeParam.bound('payment', { allowAgentValue: true }).",
    ));
    expect(() => check({ steps, workflows: [workflowOf(CLASSIFY, refunding)] })).not.toThrow();
  });

  it('checks each workflow that has the step', () => {
    expect(() => check({ steps, workflows: [workflowOf(GIVE_BACK), workflowOf(CLASSIFY, GIVE_BACK)] })).toThrow(written('classify'));
  });

  it('accepts what an agent writes when the limit says so', () => {
    expect(() => check({ steps: [{ name: 'refund', connectors: entries({ allowAgentValue: true }) }], workflows: [workflowOf(CLASSIFY, GIVE_BACK)] })).not.toThrow();
  });

  it('looks at agent steps that a workflow places, and at their bound values alone', () => {
    expect(() => check({ steps })).not.toThrow();
    expect(() => check({ steps, workflows: [workflowOf(CLASSIFY, { ...GIVE_BACK, kind: 'task', task: 'refund' })] })).not.toThrow();
    expect(() => check({ steps: [{ name: 'refund', connectors: LITERAL }], workflows: [workflowOf(CLASSIFY, GIVE_BACK)] })).not.toThrow();
  });
});
