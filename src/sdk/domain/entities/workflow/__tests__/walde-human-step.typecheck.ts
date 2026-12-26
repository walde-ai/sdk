import { z } from 'zod';

import { type CaseUser, WaldeHumanStep, WaldeUser, type WaldeHumanQuestion, type WaldeHumanRecipient, WaldeStep, WaldeTrigger, type WaldeWhatsAppFile, invokeTask, simulateWorkflowStep } from '@/node';

/**
 * What a human step compiles with, and what it must not. This file is
 * type-checked (`npm run test:types`) and never executed.
 */

interface RefundRequest {
  readonly amount: string;
  readonly orderNumber: string;
}
interface RefundDecision {
  readonly refundDecision: 'approve' | 'reject';
}

class ApproveRefund extends WaldeHumanStep<RefundRequest, RefundDecision> {
  readonly inputSchema = z.object({ amount: z.string(), orderNumber: z.string() });
  readonly outputSchema = z.object({ refundDecision: z.enum(['approve', 'reject']) });
  readonly channels = ['whatsapp'] as const;
  readonly choices = { approve: 'Approve', reject: 'Reject' };
  readonly reply = { refundDecision: 'answer' } as const;

  async ask(input: RefundRequest): Promise<WaldeHumanQuestion> {
    this.context.case.comment(`Asked in attempt ${this.context.event.source.attempt}`);
    return { to: WaldeUser.email('anna@pizzeria.example'), text: `Refund ${input.amount} for order ${input.orderNumber}?` };
  }
}

/** The step has the input of `ask` and the reply as its output. */
const step: WaldeStep<RefundRequest, RefundDecision> = WaldeStep.of(ApproveRefund).timeout('2d');
// @ts-expect-error the reply has other fields
const wrongOutput: WaldeStep<RefundRequest, { amount: number }> = WaldeStep.of(ApproveRefund);

/** A test gets the question, and not the reply that the schema describes. */
async function inTest(): Promise<WaldeHumanRecipient | null> {
  const outcome = await invokeTask(new ApproveRefund(), simulateWorkflowStep({ input: { amount: '1', orderNumber: '2' }, step: 'approveRefund' }));
  // @ts-expect-error nobody has answered
  const early = outcome.kind === 'succeeded' ? outcome.output.refundDecision : null;
  void early;
  return outcome.kind === 'succeeded' ? outcome.output.to : null;
}

/** A person from the state, in the form in which a case names its people. Only a Walde user can be asked. */
const walde: WaldeHumanRecipient = { scope: 'walde', userId: 'user-1' };
// @ts-expect-error a customer of the tenant
const customer: WaldeHumanRecipient = { scope: 'pool', pool: 'customers', userId: 'user-1' } satisfies CaseUser;
// @ts-expect-error a recipient of agents
const fromInput: WaldeHumanRecipient = WaldeUser.fromInput('manager');
// @ts-expect-error a recipient of agents
const everybody: WaldeHumanRecipient = WaldeUser.all();

/** Free text with files. */
class CollectReceipt extends WaldeHumanStep<RefundRequest, { comment: string; receipts?: readonly WaldeWhatsAppFile[] }> {
  readonly inputSchema = z.object({ amount: z.string(), orderNumber: z.string() });
  readonly outputSchema = z.object({ comment: z.string(), receipts: z.array(z.object({ id: z.string(), name: z.string(), contentType: z.string() })).optional() });
  readonly channels = ['whatsapp'] as const;
  readonly reply = { comment: 'answer', receipts: 'files' } as const;

  async ask(): Promise<WaldeHumanQuestion> {
    return { to: walde, text: 'What happened?' };
  }
}

class WithoutFieldOfReply extends CollectReceipt {
  // @ts-expect-error nothing fills the receipts
  readonly reply = { comment: 'answer' } as const;
}

class WithOtherPart extends ApproveRefund {
  // @ts-expect-error a reply has an answer and files
  readonly reply = { refundDecision: 'text' } as const;
}

class WithOtherChannel extends ApproveRefund {
  // @ts-expect-error people are asked on WhatsApp alone
  readonly channels = ['telegram'] as const;
}

class WithMethod extends ApproveRefund {
  // @ts-expect-error the handler is sealed
  async handler(): Promise<RefundDecision> {
    return { refundDecision: 'approve' };
  }
}

class WithTrigger extends ApproveRefund {
  // @ts-expect-error only a workflow runs a human step
  readonly triggers = [WaldeTrigger.httpApi()];
}

// @ts-expect-error a step says where it asks and what the reply fills
class WithoutMembers extends WaldeHumanStep<RefundRequest, RefundDecision> {
  readonly inputSchema = z.object({ amount: z.string(), orderNumber: z.string() });

  async ask(): Promise<WaldeHumanQuestion> {
    return { to: walde, text: 'Refund?' };
  }
}

void [step, wrongOutput, inTest, customer, fromInput, everybody, WithoutFieldOfReply, WithOtherPart, WithOtherChannel, WithMethod, WithTrigger, WithoutMembers];
