import { z } from 'zod';

import { WaldeConnector, type WaldeConnectorClass } from '../connector';
import { ConnectorUse } from '../connector-use';
import type { ProjectConnector } from '../resolve-run-connectors';

const EmptySchema = z.object({});

export class Stripe extends WaldeConnector {
  readonly tools = {
    listPrices: this.tool({ description: 'Lists the prices.', inputSchema: EmptySchema, outputSchema: EmptySchema, handler: async () => ({}) }),
    refundPayment: this.tool({ description: 'Refunds a payment.', inputSchema: EmptySchema, outputSchema: EmptySchema, handler: async () => ({}) }),
  };
}

/** A connector with a `use()` of its own. */
export class WhatsApp extends WaldeConnector {
  static use<TConnector extends WaldeConnector>(this: WaldeConnectorClass<TConnector>, options?: { readonly warmFor: number }): ConnectorUse<TConnector, { readonly warmFor: number } | undefined> {
    return new ConnectorUse(this, options);
  }

  readonly tools = {
    send: this.tool({ description: 'Sends a message.', inputSchema: EmptySchema, outputSchema: EmptySchema, handler: async () => ({}) }),
  };
}

/** A connector whose tool has a parameter of each kind that a limit meets. */
export class Billing extends WaldeConnector {
  readonly tools = {
    refund: this.tool({
      description: 'Refunds a payment.',
      inputSchema: z.object({
        amount: z.number().positive(),
        currency: z.enum(['eur', 'usd', 'gbp']),
        reference: z.string().optional(),
        notify: z.boolean().nullable(),
        tags: z.array(z.string()),
        quantities: z.array(z.number().int()),
        metadata: z.object({ note: z.string() }).optional(),
        code: z.string().toUpperCase(),
      }),
      outputSchema: EmptySchema,
      handler: async () => ({}),
    }),
  };
}

export const PROJECT_CONNECTORS: readonly ProjectConnector[] = [
  { connectorClass: Stripe, name: 'stripe', tools: ['listPrices', 'refundPayment'] },
  { connectorClass: WhatsApp, name: 'whats-app', tools: ['send'] },
  { connectorClass: Billing, name: 'billing', tools: ['refund'] },
];

/** `connector.tool` of each entry. */
export function labelsOf(entries: readonly { readonly connector: string; readonly tool: string }[]): string[] {
  return entries.map(({ connector, tool }) => `${connector}.${tool}`);
}
