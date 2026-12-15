/**
 * Compile-time pins of the store data plane's parameter types. Type-checked
 * by `npm run test:types` (`tsc -p tsconfig.typecheck.json`) and never
 * executed: every assertion is an assignment that compiles only when the
 * inferred type is the intended one, or an `@ts-expect-error` that fails the
 * check unless the line is refused.
 */
import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeStore } from '@/sdk/domain/entities/store';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeStoreVersion } from '@/sdk/domain/entities/store-version';
import type { Option, Result } from '@/std';

function schemaOf<TDocument>(): { safeParse(input: unknown): { success: true; data: TDocument } | { success: false; error: { issues: [] } } } {
  return { safeParse: (input): { success: true; data: TDocument } => ({ success: true, data: input as TDocument }) };
}

class Lead20261205 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-05';
  static readonly schema = schemaOf<{ email: string; firstName: string }>();
}

class Lead20261101 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-11-01';
  static readonly schema = schemaOf<{ email: string; name: string }>();

  static upgrade(lead: { email: string; name: string }) {
    return { email: lead.email, firstName: lead.name };
  }
}

class LeadsStore extends WaldeStore {
  static readonly partitionKey = 'email';
  static readonly schema = WaldeStore.versions(Lead20261205, Lead20261101);
}

class AnyStore extends WaldeStore {}

class WideKeyStore extends WaldeStore {
  static readonly partitionKey: string = 'email';
}

class AnyKeyedStore extends WaldeStore {
  static readonly partitionKey = 'id';
}

type Lead = { email: string; firstName: string };

class StoreTypeCheckHandler extends WaldeApi<undefined, void> {
  readonly inputSchema = schemaOf<undefined>();
  readonly permissions = [
    LeadsStore.grant().read().write(),
    AnyKeyedStore.grant().read().write(),
    AnyStore.grant().read().write(),
    WideKeyStore.grant().read().write(),
  ];

  async handler(): Promise<void> {
    this.keysAreTypedByThePartitionKeyLiteral();
    this.theResolvedTypesAreTheCurrentDocumentType();
    this.anyStoreIsAnOpenRecordKeyedById();
    this.anUnkeyedAnyStoreRequiresNoAttributeAtCompileTime();
    this.aWidePartitionKeyAcceptsAnyOneProperty();
  }

  private keysAreTypedByThePartitionKeyLiteral(): void {
    const store = this.cloud().store(LeadsStore);

    store.get({ email: 'ada@example.com' });
    // @ts-expect-error — a call with another property name does not compile
    store.get({ id: 'ada@example.com' });
    // @ts-expect-error — a key carries exactly one property
    store.get({ email: 'ada@example.com', extra: true });
    // @ts-expect-error — the key is a string
    store.get({ email: 42 });

    // The document type intersected with the required key: the partition key cannot be omitted.
    store.put({ email: 'ada@example.com', firstName: 'Ada' });
    // @ts-expect-error — a put whose document lacks the key does not compile
    store.put({ firstName: 'Ada' });
    // @ts-expect-error — a put whose document lacks a field of the current version does not compile
    store.put({ email: 'ada@example.com' });
    // @ts-expect-error — the key attribute is typed by its name, not by another
    store.put({ id: 'ada@example.com', firstName: 'Ada' });

    store.delete({ email: 'ada@example.com' });
    // @ts-expect-error — delete is keyed by the partition key too
    store.delete({ id: 'ada@example.com' });

    void store;
  }

  private theResolvedTypesAreTheCurrentDocumentType(): void {
    const found: Promise<Result<Option<Lead>, WaldeError>> = this.cloud().store(LeadsStore).get({ email: 'ada@example.com' }).resolve();
    // @ts-expect-error — an older version's shape is not the document type
    const stale: Promise<Result<Option<{ email: string; name: string }>, WaldeError>> = this.cloud().store(LeadsStore).get({ email: 'ada@example.com' }).resolve();
    const saved: Promise<Result<void, WaldeError>> = this.cloud().store(LeadsStore).put({ email: 'ada@example.com', firstName: 'Ada' }).resolve();
    const removed: Promise<Result<void, WaldeError>> = this.cloud().store(LeadsStore).delete({ email: 'ada@example.com' }).resolve();

    const page = this.cloud().store(LeadsStore).scan().limit(50).resolve();
    const secondPage = this.cloud().store(LeadsStore).scan().limit(50).cursor('opaque').resolve();
    const render = async (): Promise<string[]> => {
      const first = (await page).unwrap();
      const rest = (await secondPage).unwrap();
      const lead: Lead = first.items[0];
      const next: string = first.nextCursor;
      return [lead.firstName, rest.items.length > 0 ? rest.items[0].email : next];
    };
    void render;
    void found;
    void stale;
    void saved;
    void removed;
  }

  private anyStoreIsAnOpenRecordKeyedById(): void {
    const store = this.cloud().store(AnyKeyedStore);
    store.put({ id: 'a', whatever: true, nested: { deep: [1, 'two'] } });
    // @ts-expect-error — the key attribute is required on a store with ANY too
    store.put({ whatever: true });
    // @ts-expect-error — and it is a string
    store.put({ id: 42 });
    const anything: Promise<Result<Option<Record<string, unknown>>, WaldeError>> = store.get({ id: 'a' }).resolve();
    // @ts-expect-error — reads and deletes stay keyed by the literal
    store.get({ slug: 'a' });
    void anything;
  }

  private anUnkeyedAnyStoreRequiresNoAttributeAtCompileTime(): void {
    const store = this.cloud().store(AnyStore);
    // No literal partition key: any document compiles, and the key is validated when the future is created.
    store.put({ whatever: true });
    store.put({});
    void store;
  }

  private aWidePartitionKeyAcceptsAnyOneProperty(): void {
    const store = this.cloud().store(WideKeyStore);
    store.get({ email: 'ada@example.com' });
    store.get({ id: 'ada@example.com' });
    store.put({ id: 'a', title: 'typed by no schema' });
    store.delete({ slug: 'a-slug' });
  }
}

void StoreTypeCheckHandler;
