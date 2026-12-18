/**
 * Compile-time pins of the store extensions: composite keys, the new
 * operations and their grants, index names, and transactions typed by the
 * handler's grants. Type-checked by `npm run test:types` and never executed.
 */
import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeStore } from '@/sdk/domain/entities/store';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeCloud } from '@/sdk/domain/entities/grant/walde-cloud-types';
import type { WaldeStoreGrant } from '@/sdk/domain/entities/store-grant';
import { WaldeStoreVersion } from '@/sdk/domain/entities/store-version';
import type {
  StoreCreateOutcome,
  StorePage,
  StoreTransactionOutcome,
  StoreUpdateOutcome,
} from '@/sdk/domain/ports/in/store-operations';
import type { Result } from '@/std';

function schemaOf<TDocument>(): { safeParse(input: unknown): { success: true; data: TDocument } | { success: false; error: { issues: [] } } } {
  return { safeParse: (input): { success: true; data: TDocument } => ({ success: true, data: input as TDocument }) };
}

type Invoice = { customerId: string; invoiceId: string; status: string; issuedAt: string; number: string; total: number; paid: number };

class Invoice20261218 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-18';
  static readonly schema = schemaOf<Invoice>();
}

class InvoicesStore extends WaldeStore {
  static readonly partitionKey = 'customerId';
  static readonly sortKey = 'invoiceId';
  static readonly indexes = {
    byStatus: WaldeStore.index({ partitionKey: 'status', sortKey: 'issuedAt' }),
    byNumber: WaldeStore.index({ partitionKey: 'number', sortKey: WaldeStore.NO_SORT_KEY }),
  };
  static readonly schema = WaldeStore.versions(Invoice20261218);
}

class PaymentsStore extends WaldeStore {
  static readonly partitionKey = 'paymentId';
}

class CustomersStore extends WaldeStore {
  static readonly partitionKey = 'customerId';
}

class StoreExtensionsTypeCheckHandler extends WaldeApi<undefined, void> {
  readonly inputSchema = schemaOf<undefined>();
  readonly permissions = [
    InvoicesStore.grant().read().write(),
    PaymentsStore.grant().write(),
    CustomersStore.grant().read(),
  ];

  async handler(): Promise<void> {
    await this.compositeKeysCarryBothAttributes();
    await this.newOperationsResolveToTheirOutcomes();
    this.indexesAreNamedAndQueriedByTheirOwnPartitionKey();
    await this.operationsFollowTheGrants();
    await this.transactionsAreTypedByTheGrants();
  }

  private async compositeKeysCarryBothAttributes(): Promise<void> {
    const invoices = this.cloud().store(InvoicesStore);
    invoices.get({ customerId: 'c', invoiceId: 'i' });
    // @ts-expect-error — the key of a store with a sort key carries both attributes
    invoices.get({ customerId: 'c' });
    invoices.delete({ customerId: 'c', invoiceId: 'i' });
    // @ts-expect-error — a document lacking the sort key does not compile
    invoices.put({ customerId: 'c', status: 'issued', issuedAt: '', number: '', total: 1, paid: 0 });
    // A store without a sort key keeps its one-attribute key.
    const customers = this.cloud().store(CustomersStore);
    customers.get({ customerId: 'c' });
  }

  private async newOperationsResolveToTheirOutcomes(): Promise<void> {
    const invoices = this.cloud().store(InvoicesStore);
    const created: Result<StoreCreateOutcome, WaldeError> = await invoices
      .create({ customerId: 'c', invoiceId: 'i', status: 'issued', issuedAt: '2026-12-17', number: 'A-42', total: 12200, paid: 0 })
      .resolve();
    const updated: Result<StoreUpdateOutcome, WaldeError> = await invoices
      .update({ customerId: 'c', invoiceId: 'i' })
      .add({ paid: 12200 })
      .set({ status: 'paid' })
      .when(WaldeStore.where('status').eq('issued').and(WaldeStore.where('paid').lt(12200)))
      .resolve();
    // @ts-expect-error — add names attributes of the document
    invoices.update({ customerId: 'c', invoiceId: 'i' }).add({ unknown: 1 });
    const page: Result<StorePage<Invoice>, WaldeError> = await invoices
      .query({ customerId: 'c' })
      .sortKey(WaldeStore.between('2026-0001', '2026-0099'))
      .descending()
      .limit(50)
      .cursor('')
      .resolve();
    void created;
    void updated;
    void page;
  }

  private indexesAreNamedAndQueriedByTheirOwnPartitionKey(): void {
    const invoices = this.cloud().store(InvoicesStore);
    invoices.index('byStatus').query({ status: 'issued' }).sortKey(WaldeStore.beginsWith('2026-12'));
    invoices.index('byNumber').query({ number: 'A-42' });
    // @ts-expect-error — an index the store does not declare
    invoices.index('byNothing');
    // @ts-expect-error — an index is queried by its own partition key
    invoices.index('byStatus').query({ customerId: 'c' });
  }

  private async operationsFollowTheGrants(): Promise<void> {
    const customers = this.cloud().store(CustomersStore);
    customers.query({ customerId: 'c' });
    // @ts-expect-error — update needs the write grant
    customers.update({ customerId: 'c' });
    // @ts-expect-error — create needs the write grant
    customers.create({ customerId: 'c' });
    const payments = this.cloud().store(PaymentsStore);
    payments.create({ paymentId: 'p' });
    // @ts-expect-error — query needs the read grant
    payments.query({ paymentId: 'p' });
  }

  private async transactionsAreTypedByTheGrants(): Promise<void> {
    const outcome: Result<StoreTransactionOutcome, WaldeError> = await this.cloud().transaction((tx) => [
      tx.store(InvoicesStore).update({ customerId: 'c', invoiceId: 'i' }).set({ status: 'paid' }).when(WaldeStore.where('status').eq('issued')),
      tx.store(PaymentsStore).create({ paymentId: 'pay_981' }),
      tx.store(CustomersStore).check({ customerId: 'c' }).when(WaldeStore.where('active').eq(true)),
    ]).resolve();
    void outcome;

    this.cloud().transaction((tx) => [
      // @ts-expect-error — a transaction write needs the write grant on that store
      tx.store(CustomersStore).update({ customerId: 'c' }),
    ]);
    this.cloud().transaction((tx) => [
      // @ts-expect-error — a transaction check needs the read grant on that store
      tx.store(PaymentsStore).check({ paymentId: 'p' }).when(WaldeStore.where('a').exists()),
    ]);
  }
}

class UngrantedTransactionHandler extends WaldeApi<undefined, void> {
  readonly inputSchema = schemaOf<undefined>();
  readonly permissions = [PaymentsStore.grant().write()];

  async handler(): Promise<void> {
    this.cloud().transaction((tx) => [
      // @ts-expect-error — a store no grant names is refused, as store() refuses it
      tx.store(CustomersStore).check({ customerId: 'c' }).when(WaldeStore.where('a').exists()),
    ]);
  }
}

/** A helper's narrower client type still accepts a handler client with more grants. */
function helper(cloud: WaldeCloud<[WaldeStoreGrant<typeof PaymentsStore, 'write'>]>): void {
  cloud.transaction((tx) => [tx.store(PaymentsStore).put({ paymentId: 'p' })]);
}

class HelperCaller extends WaldeApi<undefined, void> {
  readonly inputSchema = schemaOf<undefined>();
  readonly permissions = [PaymentsStore.grant().write(), CustomersStore.grant().read()];

  async handler(): Promise<void> {
    helper(this.cloud());
  }
}

void StoreExtensionsTypeCheckHandler;
void UngrantedTransactionHandler;
void HelperCaller;
