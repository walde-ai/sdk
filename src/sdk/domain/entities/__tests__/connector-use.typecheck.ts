/**
 * Compile-time pins of `WaldeConnector.use()`: `allow` knows the tools of the
 * class, a class may take options of its own, and one that has none takes none.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import { WaldeAgent } from '../agent';
import { WaldeConnector } from '../connector';
import type { ConnectorToolKey, ConnectorUse } from '../connector-use';
import { Stripe, WhatsApp } from './connector-fixtures';

const key: ConnectorToolKey<Stripe> = 'listPrices';
void key;

export class Support extends WaldeAgent {
  readonly instructions = 'You help.';
  readonly connectors = [Stripe.use().allow('listPrices'), WhatsApp.use({ warmFor: 60 }).allow('send')];
}

export const anyUses: readonly ConnectorUse[] = [Stripe.use().allow('refundPayment'), WhatsApp.use().allow('send')];
export const warmFor: number | undefined = WhatsApp.use({ warmFor: 60 }).allow('send').options?.warmFor;

// @ts-expect-error the connector has no such tool
Stripe.use().allow('chargeCard');
// @ts-expect-error nor does a connector with a use() of its own
WhatsApp.use().allow('chargeCard');
// @ts-expect-error the class takes no options
Stripe.use({ warmFor: 60 });
// @ts-expect-error the option has another type
WhatsApp.use({ warmFor: 'long' });
// @ts-expect-error the tool has no such parameter
Stripe.use().allow('refundPayment', { amount: 10 });
// @ts-expect-error the base class is no connector
WaldeConnector.use();
