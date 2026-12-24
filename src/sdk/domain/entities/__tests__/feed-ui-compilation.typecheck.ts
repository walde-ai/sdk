/**
 * Compile-time pins of what a page's project compiles for its feeds (spec
 * issues/2026-12-22-walde-reactivity/spec-02-feed-subscriptions.md). The
 * registry of `dev/ui` imports each feed class for its types, so the page's
 * type check compiles the feed file and every resource file the feed grants,
 * against the browser entry of this package. A name those files import that
 * the entry lacks fails the customer's build, so everything a resource
 * declares is imported from the entry here.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import { z } from 'zod';

import {
  WaldeAuth,
  WaldeChartOfAccounts,
  WaldeFeed,
  WaldeFiles,
  WaldeLedger,
  WaldeStore,
  WaldeStoreVersion,
  WaldeUserPool,
} from '@/browser';
import type { ChartProperties, StoreDocument, WaldeFeedMessageOf, WaldeFeedParamsOf, WaldeFeedSubscriber } from '@/browser';

class CustomersUserPool extends WaldeUserPool {}

class Order20261222 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-22';
  static readonly schema = z.object({ orderId: z.string(), customerId: z.string() });
}

class Order20261101 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-11-01';
  static readonly schema = z.object({ orderId: z.string(), customer: z.string() });

  static upgrade(order: StoreDocument<typeof Order20261101>) {
    return { orderId: order.orderId, customerId: order.customer };
  }
}

class OrdersStore extends WaldeStore {
  static readonly partitionKey = 'orderId';
  static readonly schema = WaldeStore.versions(Order20261222, Order20261101);
}

class AccountProperties20261222 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-22';
  static readonly schema = z.object({ taxCode: z.string() });
}

class ItalianGaap extends WaldeChartOfAccounts {
  static readonly properties = WaldeChartOfAccounts.versions(AccountProperties20261222);
}

class Books extends WaldeLedger {
  static readonly chart = ItalianGaap;
}

class Invoices extends WaldeFiles {}

class OrderStatus extends WaldeFeed {
  readonly params = z.object({ orderId: z.string() });
  readonly message = z.object({ status: z.enum(['paid', 'shipped']) });
  readonly auth = WaldeAuth.pool(CustomersUserPool);
  readonly permissions = [
    OrdersStore.grant().read(),
    Invoices.grant().read(),
    ItalianGaap.grant().read(),
    Books.grant().read(),
    CustomersUserPool.grant().read(),
  ];

  async authorize({ user, params }: WaldeFeedSubscriber<this>): Promise<boolean> {
    const found = await this.cloud().store(OrdersStore).get({ orderId: params.orderId }).resolve();
    return found.isOk() && found.value.isSome() && found.value.value.customerId === user.id;
  }
}

function theTypesReachThePage(): void {
  const params: WaldeFeedParamsOf<OrderStatus> = { orderId: 'o-1' };
  const message: WaldeFeedMessageOf<OrderStatus> = { status: 'paid' };
  const properties: ChartProperties<typeof ItalianGaap> = { taxCode: '22' };
  void params;
  void message;
  void properties;
}

export { theTypesReachThePage };
