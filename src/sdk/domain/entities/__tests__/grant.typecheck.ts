/**
 * Compile-time pins of the grant and handler-client typing surface
 * (spec issues/2026-12-12-walde-user-pools/01-handler_permissions.md).
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`) and
 * never executed: every assertion is an assignment or call that compiles only
 * when the inferred type matches the contract, or an `@ts-expect-error` that
 * fails the check unless the compiler refuses the line.
 */
import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

import { WaldeApi } from '../api';
import { WaldeStore } from '../store';
import type { WaldeStoreClass } from '../store';
import { WaldeStoreVersion } from '../store-version';
import type { WaldeStoreGrant } from '../store-grant';
import type { WaldeAnyGrant } from '../grant/walde-grant';
import type { WaldeCloud } from '../grant/walde-cloud-types';

function acceptingSchema<T>(): { safeParse(input: unknown): { success: true; data: T } } {
  return { safeParse: (input): { success: true; data: T } => ({ success: true, data: input as T }) };
}

class Lead20261205 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-05';
  static readonly schema = acceptingSchema<{ email: string; name: string }>();
}

class LeadsStore extends WaldeStore {
  static readonly partitionKey = 'email';
  static readonly schema = WaldeStore.versions(Lead20261205);
}

class ArticlesStore extends WaldeStore {
  static readonly partitionKey = 'slug';
}

class WideKeyStore extends WaldeStore {
  static readonly partitionKey: string = 'email';
}

class EmptyStoreA extends WaldeStore {}
class EmptyStoreB extends WaldeStore {}

const ArticlesRead = ArticlesStore.grant().read();
const SharedTeamGrants = [LeadsStore.grant().read(), ArticlesRead];

// Helper typed through a named constant.
function latestArticles(cloud: WaldeCloud<[typeof ArticlesRead]>): Promise<Result<{ items: Record<string, unknown>[]; nextCursor: string }, WaldeError>> {
  return cloud.store(ArticlesStore).scan().limit(10).resolve();
}

// Helper typed through WaldeStoreGrant directly.
function countArticles(cloud: WaldeCloud<[WaldeStoreGrant<typeof ArticlesStore, 'read'>]>): Promise<Result<{ items: Record<string, unknown>[]; nextCursor: string }, WaldeError>> {
  return cloud.store(ArticlesStore).scan().resolve();
}

// Helper requiring both read and write on LeadsStore.
function upsertLead(cloud: WaldeCloud<[WaldeStoreGrant<typeof LeadsStore, 'read' | 'write'>]>): void {
  void cloud.store(LeadsStore).get({ email: 'ada@example.com' }).resolve();
  void cloud.store(LeadsStore).put({ email: 'ada@example.com', name: 'Ada' }).resolve();
}

// 1. Grants of one store spread over several entries merge.
class SplitGrantsApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [LeadsStore.grant().read(), LeadsStore.grant().write()];

  async handler(): Promise<void> {
    const found: Promise<Result<Option<{ email: string; name: string }>, WaldeError>> = this.cloud()
      .store(LeadsStore)
      .get({ email: 'ada@example.com' })
      .resolve();
    const scanned = this.cloud().store(LeadsStore).scan().limit(10).resolve();
    const saved: Promise<Result<void, WaldeError>> = this.cloud()
      .store(LeadsStore)
      .put({ email: 'ada@example.com', name: 'Ada' })
      .resolve();
    const removed: Promise<Result<void, WaldeError>> = this.cloud()
      .store(LeadsStore)
      .delete({ email: 'ada@example.com' })
      .resolve();
    upsertLead(this.cloud());
    void found;
    void scanned;
    void saved;
    void removed;
  }
}

// 1b. Grants shared through a spread merge with local grants.
class SpreadGrantsApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [...SharedTeamGrants, LeadsStore.grant().write()];

  async handler(): Promise<void> {
    await this.cloud().store(LeadsStore).get({ email: 'ada@example.com' }).resolve();
    await this.cloud().store(LeadsStore).put({ email: 'ada@example.com', name: 'Ada' }).resolve();
    await this.cloud().store(ArticlesStore).scan().resolve();
    await latestArticles(this.cloud());
    await countArticles(this.cloud());
    upsertLead(this.cloud());
    // ArticlesStore only has read, not write.
    // @ts-expect-error — missing write capability on ArticlesStore
    this.cloud().store(ArticlesStore).put({ slug: 'hello' });
  }
}

// 2 & 3. Read-only handler: ungranted store refused at store(...), write refused at operation.
class ReadOnlyLeadsApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [LeadsStore.grant().read()];

  async handler(): Promise<void> {
    await this.cloud().store(LeadsStore).get({ email: 'ada@example.com' }).resolve();
    await this.cloud().store(LeadsStore).scan().limit(25).resolve();

    // @ts-expect-error — write is not granted on LeadsStore
    this.cloud().store(LeadsStore).put({ email: 'ada@example.com', name: 'Ada' });
    // @ts-expect-error — delete requires write, not granted on LeadsStore
    this.cloud().store(LeadsStore).delete({ email: 'ada@example.com' });

    // @ts-expect-error — ArticlesStore is not granted
    this.cloud().store(ArticlesStore);
    // @ts-expect-error — WideKeyStore (partitionKey: string) does not match LeadsStore (partitionKey: 'email')
    this.cloud().store(WideKeyStore);

    // @ts-expect-error — helper requires ArticlesStore read, not LeadsStore read
    latestArticles(this.cloud());
    // @ts-expect-error — helper requires ArticlesStore read, not LeadsStore read
    countArticles(this.cloud());
  }
}

// 3b. Write-only handler: read refused at operation, read helper refused.
class WriteOnlyArticlesApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [ArticlesStore.grant().write()];

  async handler(): Promise<void> {
    await this.cloud().store(ArticlesStore).put({ slug: 'post-1', title: 'Hello' }).resolve();
    await this.cloud().store(ArticlesStore).delete({ slug: 'post-1' }).resolve();

    // @ts-expect-error — get requires read, not granted on ArticlesStore
    this.cloud().store(ArticlesStore).get({ slug: 'post-1' });
    // @ts-expect-error — scan requires read, not granted on ArticlesStore
    this.cloud().store(ArticlesStore).scan();

    // @ts-expect-error — helper requires read, handler holds write only
    latestArticles(this.cloud());
    // @ts-expect-error — helper requires read, handler holds write only
    countArticles(this.cloud());
  }
}

// 3c. Bare .grant() with no capabilities: every operation fails to compile.
class EmptyCapabilityGrantApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [LeadsStore.grant()];

  async handler(): Promise<void> {
    // @ts-expect-error — bare grant covers no read capability
    this.cloud().store(LeadsStore).get({ email: 'ada@example.com' });
    // @ts-expect-error — bare grant covers no read capability
    this.cloud().store(LeadsStore).scan();
    // @ts-expect-error — bare grant covers no write capability
    this.cloud().store(LeadsStore).put({ email: 'ada@example.com', name: 'Ada' });
    // @ts-expect-error — bare grant covers no write capability
    this.cloud().store(LeadsStore).delete({ email: 'ada@example.com' });
  }
}

// 4. Handler without permissions reaches nothing.
class NoPermissionsApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();

  async handler(): Promise<void> {
    // @ts-expect-error — no grant declared on this handler
    this.cloud().store(LeadsStore);
    // @ts-expect-error — helper requires ArticlesStore read, handler has no grants
    latestArticles(this.cloud());
  }
}

// 5. Superset client accepted by narrower helper.
class ReadWriteArticlesApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [ArticlesStore.grant().read().write(), LeadsStore.grant().write()];

  async handler(): Promise<void> {
    await latestArticles(this.cloud());
    await countArticles(this.cloud());
  }
}

// 6. Structural typing limit: two empty subclasses with default settings have
// identical types, so TypeScript treats them as interchangeable. The runtime
// guard checks exact class object identity and catches this.
class IdenticalClassesLimitApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [EmptyStoreA.grant().read()];

  async handler(): Promise<void> {
    // Accepted at compile time because EmptyStoreA and EmptyStoreB are structurally identical;
    // refused at run time by WaldeGrantSet.covers (checks exact class reference).
    await this.cloud().store(EmptyStoreB).scan().resolve();
  }
}

// 7. Wide annotation on permissions erases the grants from the type.
class WideAnnotationApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions: readonly WaldeAnyGrant[] = [LeadsStore.grant().read()];

  async handler(): Promise<void> {
    // @ts-expect-error — wide WaldeAnyGrant[] annotation erases the concrete grant
    this.cloud().store(LeadsStore);
  }
}

// A grant with a literal partitionKey does not match a wide WaldeStoreClass grant (invariance).
function wideStoreClassGrantIsInvariant(): void {
  // @ts-expect-error — typeof LeadsStore is not assignable to WaldeStoreClass inside invariant WaldeStoreGrant
  const widened: WaldeStoreGrant<WaldeStoreClass, 'read'> = LeadsStore.grant().read();
  void widened;
}

class WideStoreClassApi extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions: readonly WaldeStoreGrant<WaldeStoreClass, 'read'>[] = [WaldeStore.grant().read()];

  async handler(): Promise<void> {
    // @ts-expect-error — WaldeStoreClass does not equal typeof LeadsStore
    this.cloud().store(LeadsStore);
  }
}

void wideStoreClassGrantIsInvariant;

void SplitGrantsApi;
void SpreadGrantsApi;
void ReadOnlyLeadsApi;
void WriteOnlyArticlesApi;
void EmptyCapabilityGrantApi;
void NoPermissionsApi;
void ReadWriteArticlesApi;
void IdenticalClassesLimitApi;
void WideAnnotationApi;
void WideStoreClassApi;
