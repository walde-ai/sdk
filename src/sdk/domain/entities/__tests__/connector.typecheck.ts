/**
 * Compile-time pins of `WaldeConnector`: a handler's input and result are
 * typed by the two schemas of its tool, `this.env()` answers the declared
 * entries, and `invokeConnectorTool` knows the tools of the class.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import { z } from 'zod';

import type { Option } from '@/std';
import { invokeConnectorTool } from '@/sdk/infra/runtime/task-testing';

import { WaldeConnector } from '../connector';
import { WaldeEnv } from '../environment';

const RefundInputSchema = z.object({ paymentId: z.string(), amount: z.number().default(10) });
const RefundOutputSchema = z.object({ refundId: z.string() });

export class Stripe extends WaldeConnector {
  readonly environment = { STRIPE_SECRET_KEY: WaldeEnv.secret(), STRIPE_ACCOUNT: WaldeEnv.variable().optional() };

  readonly tools = {
    refundPayment: this.tool({
      description: 'Refunds one payment, in full or in part.',
      inputSchema: RefundInputSchema,
      outputSchema: RefundOutputSchema,
      handler: async (input) => {
        const amount: number = input.amount;
        const key: string = this.env().STRIPE_SECRET_KEY;
        const account: Option<string> = this.env().STRIPE_ACCOUNT;
        const callKey: string = this.context.run.callKey;
        this.context.logger.info('refund', { agent: this.context.run.agent, execution: this.context.execution.id });
        void [amount, key, account];
        // @ts-expect-error the environment declares no such entry
        void this.env().OTHER_KEY;
        // @ts-expect-error the input has no such member
        void input.currency;
        return { refundId: callKey };
      },
    }),
    broken: this.tool({
      description: 'Returns what its schema does not describe.',
      inputSchema: RefundInputSchema,
      outputSchema: RefundOutputSchema,
      // @ts-expect-error the result does not match outputSchema
      handler: async () => ({ refundId: 12 }),
    }),
  };
}

export class Github extends WaldeConnector {
  // @ts-expect-error a tool comes from this.tool()
  readonly tools = {
    openIssue: { description: 'Opens an issue.', inputSchema: RefundInputSchema, outputSchema: RefundOutputSchema, handler: async () => ({ refundId: '1' }) },
  };
}

export async function theHelperKnowsTheTools(): Promise<void> {
  const params = {
    input: { paymentId: 'pi_1' },
    environment: { STRIPE_SECRET_KEY: 'sk_test' },
    run: { id: 'run', agent: 'refunds', profile: 'chat', callKey: 'key' },
  };
  const outcome = await invokeConnectorTool(Stripe, 'refundPayment', params);
  if (outcome.kind === 'succeeded') {
    const refundId: string = outcome.output.refundId;
    void refundId;
  }
  if (outcome.kind === 'failed') {
    const reason: 'handler-threw' | 'invalid-output' | 'output-too-large' | 'secret-in-output' = outcome.reason;
    void reason;
  }
  // @ts-expect-error the connector has no such tool
  await invokeConnectorTool(Stripe, 'chargeCard', params);
}
