/**
 * Compile-time pins of the connectors of the platform: `message` is their one
 * tool, it needs the person, and `warmFor` belongs to WhatsApp alone.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import { WaldeAgent } from '../agent';
import { WaldeUser } from '../auth/walde-user';
import { WaldeHub, WaldeTelegram, WaldeWhatsApp } from '../channel-connectors';
import type { ConnectorUse } from '../connector-use';
import { Stripe } from './connector-fixtures';

const to = WaldeUser.fromInput('ownerEmail');

export class Support extends WaldeAgent {
  readonly instructions = 'You help.';
  readonly connectors = [Stripe.use().allow('listPrices'), WaldeWhatsApp.use({ warmFor: '5m' }).allow('message', { to })];
}

export const uses: readonly ConnectorUse[] = [
  WaldeWhatsApp.use().allow('message', { to }),
  WaldeTelegram.use().allow('message', { to: WaldeUser.email('anna@example.com') }),
  WaldeHub.use().allow('message', { to }),
];

// @ts-expect-error the person is required
WaldeHub.use().allow('message');
// @ts-expect-error an address by itself names no user
WaldeHub.use().allow('message', { to: 'anna@example.com' });
// @ts-expect-error the connector has no such tool
WaldeHub.use().allow('send', { to });
// @ts-expect-error only WhatsApp has the option
WaldeHub.use({ warmFor: '5m' });
// @ts-expect-error only WhatsApp has the option
WaldeTelegram.use({ warmFor: '5m' });
// @ts-expect-error the option is a duration
WaldeWhatsApp.use({ warmFor: 300 });
