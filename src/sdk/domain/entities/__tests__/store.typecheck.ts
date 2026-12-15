/**
 * Compile-time pins of the authoring surface. This file is type-checked by
 * `npm run test:types` (`tsc -p tsconfig.typecheck.json`) and never executed:
 * every assertion is an assignment that compiles only when the inferred type
 * is the intended one, or an `@ts-expect-error` that fails the check unless
 * the line is refused.
 */
import { WaldeApi } from '../api';
import { WaldeStore } from '../store';
import type { StoreDocument, WaldeStoreClass } from '../store';
import type { WaldeAnyGrant } from '../grant/walde-grant';
import type { WaldeStoreCapability, WaldeStoreGrant } from '../store-grant';
import { WaldeStoreVersion } from '../store-version';
import type { WaldeStoreVersionClass } from '../store-version';

function acceptingSchema<TDocument>(): { safeParse(input: unknown): { success: true; data: TDocument } } {
  return { safeParse: (input): { success: true; data: TDocument } => ({ success: true, data: input as TDocument }) };
}

class Lead20261205 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-05';
  static readonly schema = acceptingSchema<{ email: string; firstName: string }>();
}

class Lead20261101 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-11-01';
  static readonly schema = acceptingSchema<{ email: string; name: string }>();

  static upgrade(lead: StoreDocument<typeof Lead20261101>) {
    return { email: lead.email, firstName: lead.name };
  }
}

class Unversioned20261001 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-10-01';
  static readonly schema = acceptingSchema<{ email: string }>();
}

class Mistyped20260901 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-09-01';
  static readonly schema = acceptingSchema<{ email: string }>();

  static upgrade(lead: { email: string }) {
    return { somethingElse: lead.email };
  }
}

class LiteralStore extends WaldeStore {
  static readonly partitionKey = 'email';
  static readonly terminationProtection = WaldeStore.TERMINATION_PROTECTION_DISABLED;
  static readonly schema = WaldeStore.versions(Lead20261205, Lead20261101);
}

class AnyStore extends WaldeStore {}

function literalOverridesKeepTheirLiterals(): void {
  const partitionKey: 'email' = LiteralStore.partitionKey;
  const protection: false = LiteralStore.terminationProtection;
  // @ts-expect-error — the literal partition key refuses another name
  const wrong: 'id' = LiteralStore.partitionKey;
  void partitionKey;
  void protection;
  void wrong;
}

function versionsCheckTheChainAtCompileTime(): void {
  const versions = WaldeStore.versions(Lead20261205, Lead20261101);
  const current: WaldeStoreVersionClass = versions[0];
  void current;

  // @ts-expect-error — the older class lacks upgrade
  WaldeStore.versions(Lead20261205, Unversioned20261001);
  // @ts-expect-error — upgrade returns a type other than the document of the class above
  WaldeStore.versions(Lead20261205, Mistyped20260901);
  // @ts-expect-error — a class that does not extend WaldeStoreVersion
  WaldeStore.versions(Lead20261205, { schemaVersion: 'x' });
}

function theDocumentTypeIsTheFirstClassDocument(): void {
  const current: StoreDocument<typeof LiteralStore> = { email: 'ada@example.com', firstName: 'Ada' };
  // @ts-expect-error — an older version's shape is not the current document type
  const stale: StoreDocument<typeof LiteralStore> = { email: 'ada@example.com', name: 'Ada' };
  const older: StoreDocument<typeof Lead20261101> = { email: 'ada@example.com', name: 'Ada' };
  void current;
  void stale;
  void older;
}

function anyStoreDocumentsAreOpenRecords(): void {
  const anything: StoreDocument<typeof AnyStore> = { whatever: true, count: 1 };
  const base: StoreDocument<typeof WaldeStore> = {};
  void anything;
  void base;
}

function storeClassesAreConstructorTyped(): void {
  const literal: WaldeStoreClass = LiteralStore;
  const any: WaldeStoreClass = AnyStore;
  void literal;
  void any;
}

function grantBuilderIsTyped(): void {
  const capability: WaldeStoreCapability = 'read';
  const grant: WaldeStoreGrant<typeof LiteralStore, 'read' | 'write'> = LiteralStore.grant().read().write();
  void capability;
  void grant;
}

class DeclaringApi extends WaldeApi<unknown, unknown> {
  readonly inputSchema = acceptingSchema<unknown>();

  readonly permissions = [LiteralStore.grant().read().write()];

  async handler(): Promise<unknown> {
    return undefined;
  }
}

function thePermissionsMemberIsDeclaredBesideTheInputSchema(): void {
  const permissions: readonly WaldeAnyGrant[] = new DeclaringApi().permissions;
  void permissions;
}

void literalOverridesKeepTheirLiterals;
void versionsCheckTheChainAtCompileTime;
void theDocumentTypeIsTheFirstClassDocument;
void anyStoreDocumentsAreOpenRecords;
void storeClassesAreConstructorTyped;
void grantBuilderIsTyped;
void thePermissionsMemberIsDeclaredBesideTheInputSchema;
