import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { StepResultV1 } from '@/sdk/contracts/workflow-step/v1/step-result-v1';
import { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import { type WaldeHumanQuestion, WaldeHumanStep } from '@/sdk/domain/entities/workflow/walde-human-step';
import { createTaskHandler } from '@/sdk/infra/lambda/walde-task-handler';

import { invokeTask, simulateSchedule, simulateWorkflowStep } from '../task-testing';
import { LAMBDA_HOST, stepInvocation } from './workflow-step-fixtures';

interface Refund {
  readonly amount: string;
}
interface Decision {
  readonly refundDecision: 'approve' | 'reject';
}

type Ask = (input: Refund, step: ApproveRefund) => Promise<unknown>;

const QUESTION: WaldeHumanQuestion = { to: WaldeUser.email('anna@pizzeria.example'), text: 'Refund 24.50?' };

class ApproveRefund extends WaldeHumanStep<Refund, Decision> {
  readonly inputSchema = z.object({ amount: z.string() });
  readonly outputSchema = z.object({ refundDecision: z.enum(['approve', 'reject']) });
  readonly channels = ['whatsapp'] as const;
  readonly choices = { approve: 'Approve', reject: 'Reject' };
  readonly reply = { refundDecision: 'answer' } as const;

  constructor(private readonly onAsk: Ask = async ({ amount }) => ({ ...QUESTION, text: `Refund ${amount}?` })) {
    super();
  }

  async ask(input: Refund): Promise<WaldeHumanQuestion> {
    return (await this.onAsk(input, this)) as WaldeHumanQuestion;
  }

  /** Posts to the case, which only a subclass can. */
  comment(text: string): void {
    this.context.case.comment(text);
  }
}

const IN_TEST = simulateWorkflowStep({ input: { amount: '24.50' }, step: 'approveRefund' });

describe('WaldeHumanStep', () => {
  beforeEach(() => {
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation(() => undefined);
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** One attempt as the engine starts it. */
  const attempt = async (ask?: Ask, overrides: Parameters<typeof stepInvocation>[0] = {}): Promise<StepResultV1> => {
    const handler = createTaskHandler(new ApproveRefund(ask) as never, { taskName: 'approve-refund', defaultTaskKind: 'task', userPools: [] });
    const invocation = stepInvocation({ task: { name: 'approve-refund', version: 1 }, input: { kind: 'inline', value: { amount: '24.50' } }, ...overrides });
    return (await handler.handle(invocation, LAMBDA_HOST)) as StepResultV1;
  };

  it('reports its question as the output, which is not what its schema describes, and what it posted beside it', async () => {
    const result = await attempt(async ({ amount }, step) => {
      step.comment('Asking Anna');
      return { ...QUESTION, text: `Refund ${amount}?` };
    });
    expect(result).toMatchObject({
      outcome: 'succeeded',
      output: { kind: 'inline', value: { to: { kind: 'email', email: 'anna@pizzeria.example' }, text: 'Refund 24.50?' } },
      posts: [{ kind: 'comment', text: 'Asking Anna' }],
      error: null,
    });
  });

  it.each<[string, unknown, unknown]>([
    ['nothing', undefined, {}],
    ['an answer of its schema', { refundDecision: 'approve' }, { refundDecision: 'approve' }],
    ['a text', 'Refund?', 'Refund?'],
  ])('leaves it to the engine to refuse %s in place of a question', async (_, returned, value) => {
    await expect(attempt(async () => returned)).resolves.toMatchObject({ outcome: 'succeeded', output: { kind: 'inline', value } });
  });

  it('fails when ask throws', async () => {
    await expect(attempt(async () => { throw new Error('no manager on duty'); })).resolves.toMatchObject({
      outcome: 'failed', error: { code: 'handler-error', message: 'no manager on duty' },
    });
  });

  it('refuses an input that does not fit, before ask', async () => {
    const ask = vi.fn<Ask>();
    await expect(attempt(ask, { input: { kind: 'inline', value: {} } })).resolves.toMatchObject({ outcome: 'failed', error: { code: 'invalid-input' } });
    expect(ask).not.toHaveBeenCalled();
  });

  it('cannot run by any other trigger', async () => {
    const ask = vi.fn<Ask>();
    const outcome = await invokeTask(new ApproveRefund(ask) as never, { ...simulateSchedule({ triggerId: 'nightly', taskName: 'approve-refund' }), input: { amount: '24.50' } });
    expect(outcome).toMatchObject({ kind: 'misconfigured', reason: 'unauthorized-trigger', message: 'Human step approve-refund runs only as a step of a workflow.' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('answers its question in a test, and needs no token there', async () => {
    const outcome = await invokeTask(new ApproveRefund(), { ...IN_TEST, completionToken: undefined });
    expect(outcome).toMatchObject({ kind: 'succeeded', output: { to: { kind: 'email', email: 'anna@pizzeria.example' }, text: 'Refund 24.50?' } });
  });

  it('is not stopped by the timeout of its step, which limits the wait and not ask', async () => {
    const step = new ApproveRefund(async () => {
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      return QUESTION;
    });
    const outcome = await invokeTask(step, { ...IN_TEST, stepTimeout: { seconds: 1, endsAt: Date.now() - 5_000 } });
    expect(outcome).toMatchObject({ kind: 'succeeded' });
  });

  it('names itself in the error of a step that reads its context outside of a run', () => {
    expect(() => new ApproveRefund().comment('early')).toThrow('Human step ApproveRefund read this.context outside of an invocation.');
  });

  describe('its handler', () => {
    it('stays the sealed one beside a method of the same name', async () => {
      const replaced = vi.fn();
      class Untyped extends (ApproveRefund as unknown as new () => object) {
        handler(): void {
          replaced();
        }
      }
      const outcome = await invokeTask(new Untyped() as never, IN_TEST);
      expect(outcome).toMatchObject({ kind: 'succeeded', output: { text: 'Refund 24.50?' } });
      expect(replaced).not.toHaveBeenCalled();
    });

    it('cannot be set', () => {
      expect(() => { (new ApproveRefund() as unknown as { handler: unknown }).handler = async (): Promise<void> => undefined; }).toThrow(TypeError);
    });
  });
});
