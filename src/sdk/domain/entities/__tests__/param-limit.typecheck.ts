/**
 * Compile-time pins of `WaldeParam`: `allow` takes only the limits that fit the
 * type of a parameter, or of its elements.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import { z } from 'zod';

import type { ParamLimits } from '../param-limit';
import { WaldeParam } from '../param-limit';
import { Billing } from './connector-fixtures';

const use = Billing.use();

use.allow('refund');
use.allow('refund', { amount: WaldeParam.range({ min: 1, max: 500 }), currency: WaldeParam.oneOf(['eur', 'usd']), notify: WaldeParam.fixed(true) });
use.allow('refund', { reference: WaldeParam.prefix('order-'), tags: WaldeParam.oneOf(['a', 'b']), quantities: WaldeParam.range({ min: 0, max: 3 }) });
use.allow('refund', { amount: WaldeParam.fixed(10), currency: WaldeParam.fixed('eur') });

const { bound } = WaldeParam;
use.allow('refund', { amount: WaldeParam.range({ min: 1, max: bound('total') }), currency: WaldeParam.oneOf(bound('currencies')), notify: WaldeParam.fixed(bound('notify')) });
use.allow('refund', { reference: WaldeParam.prefix(bound('order', { allowAgentValue: true })), tags: WaldeParam.fixed(bound('tag')), amount: WaldeParam.range({ min: bound('low'), max: 9 }) });
// @ts-expect-error a bound value is no limit by itself
use.allow('refund', { amount: bound('total') });
// @ts-expect-error a list holds literals, or is bound as a whole
WaldeParam.oneOf(['eur', bound('currency')]);
// @ts-expect-error a prefix takes a text, bound or not
use.allow('refund', { amount: WaldeParam.prefix(bound('total')) });
// @ts-expect-error a range takes a number, bound or not
use.allow('refund', { currency: WaldeParam.range({ min: bound('low'), max: bound('high') }) });
// @ts-expect-error an object takes no limit
use.allow('refund', { metadata: WaldeParam.fixed(bound('note')) });

// @ts-expect-error the tool has no such parameter
use.allow('refund', { amout: WaldeParam.fixed(10) });
// @ts-expect-error a range takes a number
use.allow('refund', { currency: WaldeParam.range({ min: 1, max: 2 }) });
// @ts-expect-error a prefix takes a text
use.allow('refund', { amount: WaldeParam.prefix('1') });
// @ts-expect-error the value has another type
use.allow('refund', { amount: WaldeParam.fixed('10') });
// @ts-expect-error the value is none of the enum
use.allow('refund', { currency: WaldeParam.oneOf(['eur', 'chf']) });
// @ts-expect-error the elements have another type
use.allow('refund', { tags: WaldeParam.fixed(1) });
// @ts-expect-error an object takes no limit
use.allow('refund', { metadata: WaldeParam.fixed('x') });
// @ts-expect-error a value alone is no limit
use.allow('refund', { amount: 10 });
// @ts-expect-error a text has no order
WaldeParam.range({ min: 'a', max: 'b' });

// @ts-expect-error a union of types takes no limit
export const mixed: ParamLimits<{ id: string | number }> = { id: WaldeParam.fixed('x') };

const Loose = z.looseObject({
  amount: z.number(),
  currency: z.enum(['eur', 'usd']),
  customer: z.string().brand('CustomerId'),
  cents: z.number().brand('Cents').optional(),
  ids: z.array(z.string().brand('Id')),
});

/** The members of a loose object beside the declared ones take no limit, and a brand takes the values of its base type. */
export const loose: ParamLimits<z.infer<typeof Loose>> = {
  amount: WaldeParam.range({ min: 1, max: 2 }),
  currency: WaldeParam.fixed('eur'),
  customer: WaldeParam.oneOf(['cus_1', 'cus_2']),
  cents: WaldeParam.fixed(5),
  ids: WaldeParam.prefix('id_'),
};
// @ts-expect-error a loose object has no parameter of this name
export const misspelt: ParamLimits<z.infer<typeof Loose>> = { amout: WaldeParam.fixed(1) };
// @ts-expect-error the base type of the brand is a text
export const branded: ParamLimits<z.infer<typeof Loose>> = { customer: WaldeParam.fixed(1) };
// @ts-expect-error the value is none of the enum
export const looseEnum: ParamLimits<z.infer<typeof Loose>> = { currency: WaldeParam.fixed('chf') };
