import type { WaldeStoreClass } from '@/sdk/domain/entities/store';
import type { WaldeStoreCapability } from '@/sdk/domain/entities/store-grant';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { UserPoolCapability } from '@/sdk/domain/entities/user-pool-grant';
import type {
  WaldeStoreOperations,
  WaldeStoreTransactionFuture,
  WaldeStoreTransactionOperation,
  WaldeStoreTransactionOperations,
} from '@/sdk/domain/ports/in/store-operations';
import type {
  BuildUserPoolVerbBundle,
  WaldeGrantedUserPoolFromBundle,
} from '@/sdk/domain/ports/in/user-pool-operations';
import type { WaldeAnyGrant, WaldeGrant } from './walde-grant';
import type { WaldeChartOfAccountsClass } from '@/sdk/domain/entities/chart-of-accounts';
import type { WaldeChartCapability } from './chart-grant';
import type {
  WaldeAccountOperations,
  WaldeChartBookOperations,
} from '@/sdk/domain/ports/in/chart-operations';
import type { WaldeLedgerClass } from '@/sdk/domain/entities/ledger';
import type { WaldeLedgerCapability } from './ledger-grant';
import type {
  WaldeLedgerBookOperations,
  WaldeLedgerBooksOperations,
  WaldeLedgerEntriesOperations,
} from '@/sdk/domain/ports/in/ledger-operations';
import type { WaldeFilesClass } from '@/sdk/domain/entities/files';
import type { WaldeFilesCapability } from '@/sdk/domain/entities/files-grant';
import type { WaldeFilesOperations } from '@/sdk/domain/ports/in/files-operations';
import type { WaldeFeedClass, WaldeFeedParamsOf } from '@/sdk/domain/entities/feed';
import type { WaldeFeedCapability } from '@/sdk/domain/entities/feed-grant';
import type { WaldeFeedOperations } from '@/sdk/domain/ports/in/feed-operations';
import type { CaseParams } from '@/sdk/domain/entities/case/case-address';
import type { WaldeCloudCaseOperations, WaldeCloudCasesOperations } from '@/sdk/domain/ports/in/cloud-case-operations';
import type { WaldeCaseCapability, WaldeCases } from './case-grant';
import type { WaldeCaseOperationCapability, WaldeCasesOperationCapability } from './case-operation-capability';
import type { WaldeCloudWhatsAppOperations, WhatsAppNumberParams } from '@/sdk/domain/ports/in/cloud-whatsapp-operations';
import type { WaldeWhatsAppCapability, WaldeWhatsAppNumbers } from './whatsapp-grant';
import type { WaldeCloudStripeAccountOperations, WaldeStripeClass } from '@/sdk/domain/ports/in/cloud-stripe-operations';
import type { WaldeStripeAccount, WaldeStripeCapability } from './stripe-grant';
import type { WaldeCloudStaffOperations } from '@/sdk/domain/ports/in/cloud-walde-staff-operations';
import type { WaldeStaff, WaldeStaffCapability } from './walde-staff-grant';
import type { WaldeCloudUsageOperations } from '@/sdk/domain/ports/in/cloud-usage-operations';
import type { WaldeUsage, WaldeUsageCapability } from './walde-usage-grant';

declare const WALDE_CLOUD_GRANTS: unique symbol;

// Every grant-typed surface below wraps its object type in
// `[TParam] extends [Constraint] ? { ... } : never`. The condition always
// holds, so the type is unchanged, but a resolved conditional carries no
// type-alias identity. TypeScript relates two instantiations of one generic
// alias through the variance it measures for the alias's parameters, and here
// it measures covariance in the grant or capability union: that refuses a
// client with more grants or capabilities where a helper expects fewer
// (#1880). Without the alias the checker compares members: a granted
// operation is assignable to `WaldeMissingPermission`, and the grant-triples
// brand on `WaldeGrantedCloud` refuses a client missing a required grant.

/**
 * The signature of an operation no grant covers. Its `this` parameter is a
 * string literal type naming the missing capability so the compiler prints
 * error TS2684 with the exact refusal text regardless of arguments. The
 * `never` rest parameter and `unknown` return type allow a client with more
 * capabilities to remain assignable to a narrower helper client type.
 */
export type WaldeMissingPermission<
  TCapability extends string,
  TKind extends string,
> = (
  this: `missing permission: add .grant().${TCapability}() for this ${TKind} to readonly permissions`,
  ...args: never[]
) => unknown;

/**
 * Distributive conditional type that merges every grant in `TGrant` matching
 * `TKind` and the exact `TResource` (checked through the invariant function
 * form) into the union of their capabilities.
 */
export type WaldeGrantCapabilities<
  TGrant extends WaldeAnyGrant,
  TKind extends string,
  TResource,
> = TGrant extends WaldeGrant<TKind, infer R, infer C>
  ? ((resource: R) => R) extends ((resource: TResource) => TResource)
    ? ((resource: TResource) => TResource) extends ((resource: R) => R)
      ? C
      : never
    : never
  : never;

type WaldeMatchingGrant<
  TGrant extends WaldeAnyGrant,
  TKind extends string,
  TResource,
> = TGrant extends WaldeGrant<TKind, infer R, infer _C>
  ? ((resource: R) => R) extends ((resource: TResource) => TResource)
    ? ((resource: TResource) => TResource) extends ((resource: R) => R)
      ? true
      : never
    : never
  : never;

type WaldeGrantTripleForCapability<
  TKind extends string,
  TResource,
  TCapability extends string,
> = TCapability extends string
  ? {
      readonly kind: (kind: TKind) => TKind;
      readonly resource: (resource: TResource) => TResource;
      readonly capability: (capability: TCapability) => TCapability;
    }
  : never;

/**
 * Maps a grant union to one invariant object triple per granted
 * `(kind, resource, capability)`. Placed in a contravariant function
 * parameter position on `WaldeGrantedCloud` so one client is assignable to
 * another iff every triple required by the target is present in the source.
 */
export type WaldeGrantTriples<TGrant extends WaldeAnyGrant> =
  TGrant extends WaldeGrant<infer TKind, infer TResource, infer TCapability>
    ? WaldeGrantTripleForCapability<TKind, TResource, TCapability>
    : never;

type WaldeStoreOperationCapability = {
  readonly get: 'read';
  readonly scan: 'read';
  readonly query: 'read';
  readonly index: 'read';
  readonly put: 'write';
  readonly create: 'write';
  readonly update: 'write';
  readonly delete: 'write';
};

type WaldeStoreTransactionOperationCapability = {
  readonly check: 'read';
  readonly create: 'write';
  readonly put: 'write';
  readonly update: 'write';
  readonly delete: 'write';
};

/**
 * The store operation surface returned by `this.cloud().store(StoreClass)`:
 * each operation whose required capability is in `TCapabilities` carries its
 * full signature from `WaldeStoreOperations`; every other operation resolves
 * to `WaldeMissingPermission`.
 */
export type WaldeGrantedStore<
  TStoreClass extends WaldeStoreClass,
  TCapabilities extends WaldeStoreCapability,
> = [TCapabilities] extends [WaldeStoreCapability] ? {
  [K in keyof WaldeStoreOperationCapability]: WaldeStoreOperationCapability[K] extends TCapabilities
    ? WaldeStoreOperations<TStoreClass>[K]
    : WaldeMissingPermission<WaldeStoreOperationCapability[K], 'store'>;
} : never;

/**
 * The operations of one store inside a transaction callback, typed by the
 * handler's grants as `WaldeGrantedStore` types the store's own operations:
 * `check` needs `read`, every other operation `write`.
 */
export type WaldeGrantedTransactionStore<
  TStoreClass extends WaldeStoreClass,
  TCapabilities extends WaldeStoreCapability,
> = [TCapabilities] extends [WaldeStoreCapability] ? {
  [K in keyof WaldeStoreTransactionOperationCapability]: WaldeStoreTransactionOperationCapability[K] extends TCapabilities
    ? WaldeStoreTransactionOperations<TStoreClass>[K]
    : WaldeMissingPermission<WaldeStoreTransactionOperationCapability[K], 'store'>;
} : never;

/**
 * The `tx` a transaction callback receives: `tx.store(StoreClass)`, refused
 * at compile time for a store no grant names, exactly as `store()` is.
 */
export type WaldeGrantedTransaction<TGrant extends WaldeAnyGrant> = {
  store<TStoreClass extends WaldeStoreClass>(
    this: [WaldeMatchingGrant<TGrant, 'store', TStoreClass>] extends [never]
      ? 'missing permission: add a grant of this store to readonly permissions'
      : unknown,
    storeClass: TStoreClass,
  ): WaldeGrantedTransactionStore<TStoreClass, WaldeGrantCapabilities<TGrant, 'store', TStoreClass>>;
};

type WaldeChartBookOperationCapability = {
  readonly list: 'read';
  readonly create: 'manage';
};

type WaldeAccountOperationCapability = {
  readonly get: 'read';
  readonly rename: 'manage';
  readonly properties: 'manage';
  readonly deactivate: 'manage';
  readonly reactivate: 'manage';
};

/**
 * The operations of one account, typed by the handler's grants: `get`
 * needs `read`, every mutation `manage`.
 */
export type WaldeGrantedAccount<
  TChartClass extends WaldeChartOfAccountsClass,
  TCapabilities extends WaldeChartCapability,
> = [TCapabilities] extends [WaldeChartCapability] ? {
  [K in keyof WaldeAccountOperationCapability]: WaldeAccountOperationCapability[K] extends TCapabilities
    ? WaldeAccountOperations<TChartClass>[K]
    : WaldeMissingPermission<WaldeAccountOperationCapability[K], 'chart'>;
} : never;

/**
 * The operations of one book, typed by the handler's grants: `list` needs
 * `read`, `create` needs `manage`, and `account(code)` is navigation.
 */
export type WaldeGrantedChartBook<
  TChartClass extends WaldeChartOfAccountsClass,
  TCapabilities extends WaldeChartCapability,
> = [TCapabilities] extends [WaldeChartCapability] ? {
  [K in keyof WaldeChartBookOperationCapability]: WaldeChartBookOperationCapability[K] extends TCapabilities
    ? WaldeChartBookOperations<TChartClass>[K]
    : WaldeMissingPermission<WaldeChartBookOperationCapability[K], 'chart'>;
} & {
  account(code: string): WaldeGrantedAccount<TChartClass, TCapabilities>;
} : never;

/** The chart surface `this.cloud().chart(Chart)` returns. */
export type WaldeGrantedChart<
  TChartClass extends WaldeChartOfAccountsClass,
  TCapabilities extends WaldeChartCapability,
> = [TCapabilities] extends [WaldeChartCapability] ? {
  book(id: string): WaldeGrantedChartBook<TChartClass, TCapabilities>;
} : never;

type WaldeLedgerEntriesOperationCapability = {
  readonly post: 'post';
  readonly reverse: 'post';
  readonly get: 'read';
  readonly list: 'read';
};

type WaldeLedgerBookOperationCapability = {
  readonly balance: 'read';
  readonly balances: 'read';
  readonly trialBalance: 'read';
  readonly lines: 'read';
};

/**
 * The entries of one book, typed by the handler's grants: `post` and
 * `reverse` need `post`, `get` and `list` need `read`.
 */
export type WaldeGrantedLedgerEntries<TCapabilities extends WaldeLedgerCapability> = [TCapabilities] extends [WaldeLedgerCapability] ? {
  [K in keyof WaldeLedgerEntriesOperationCapability]: WaldeLedgerEntriesOperationCapability[K] extends TCapabilities
    ? WaldeLedgerEntriesOperations[K]
    : WaldeMissingPermission<WaldeLedgerEntriesOperationCapability[K], 'ledger'>;
} : never;

/** One book of a ledger, typed by the handler's grants: every read needs `read`, and `entries()` is navigation. */
export type WaldeGrantedLedgerBook<TCapabilities extends WaldeLedgerCapability> = [TCapabilities] extends [WaldeLedgerCapability] ? {
  [K in keyof WaldeLedgerBookOperationCapability]: WaldeLedgerBookOperationCapability[K] extends TCapabilities
    ? WaldeLedgerBookOperations[K]
    : WaldeMissingPermission<WaldeLedgerBookOperationCapability[K], 'ledger'>;
} & {
  entries(): WaldeGrantedLedgerEntries<TCapabilities>;
} : never;

/** The ledger surface `this.cloud().ledger(Ledger)` returns. */
export type WaldeGrantedLedger<TCapabilities extends WaldeLedgerCapability> = [TCapabilities] extends [WaldeLedgerCapability] ? {
  book(id: string): WaldeGrantedLedgerBook<TCapabilities>;
  books(): {
    list: 'read' extends TCapabilities ? WaldeLedgerBooksOperations['list'] : WaldeMissingPermission<'read', 'ledger'>;
  };
} : never;

type WaldeFilesOperationCapability = {
  readonly put: 'write';
  readonly delete: 'write';
  readonly get: 'read';
  readonly read: 'read';
  readonly list: 'read';
  readonly downloadTarget: 'read';
  readonly uploadTarget: 'write';
};

/**
 * The file store surface returned by `this.cloud().files(Store)`: each
 * operation whose capability is granted keeps its signature from
 * `WaldeFilesOperations`; every other becomes `WaldeMissingPermission`.
 */
export type WaldeGrantedFiles<TCapabilities extends WaldeFilesCapability> = [TCapabilities] extends [WaldeFilesCapability] ? {
  [K in keyof WaldeFilesOperationCapability]: WaldeFilesOperationCapability[K] extends TCapabilities
    ? WaldeFilesOperations[K]
    : WaldeMissingPermission<WaldeFilesOperationCapability[K], 'file store'>;
} : never;

/** The parameters `feed()` takes after the class: none for a feed that declares none. */
export type WaldeFeedParamsArgument<TFeedClass extends WaldeFeedClass> =
  [WaldeFeedParamsOf<InstanceType<TFeedClass>>] extends [undefined]
    ? []
    : [params: WaldeFeedParamsOf<InstanceType<TFeedClass>>];

/** The operations the grants of one feed cover: `publish`, or the missing permission. */
export type WaldeGrantedFeed<TFeedClass extends WaldeFeedClass, TCapabilities extends WaldeFeedCapability> =
  [TCapabilities] extends [never]
    ? { readonly publish: WaldeMissingPermission<'publish', 'feed'> }
    : WaldeFeedOperations<InstanceType<TFeedClass>>;

/** The cases of the site, `this.cloud().cases()`, typed by the handler's grants. */
export type WaldeGrantedCases<TCapabilities extends WaldeCaseCapability> = [TCapabilities] extends [WaldeCaseCapability] ? {
  [K in keyof WaldeCasesOperationCapability]: WaldeCasesOperationCapability[K] extends TCapabilities
    ? WaldeCloudCasesOperations[K]
    : WaldeMissingPermission<WaldeCasesOperationCapability[K], 'case'>;
} : never;

/** One case, `this.cloud().case({ reference })`, typed by the handler's grants. */
export type WaldeGrantedCase<TCapabilities extends WaldeCaseCapability> = [TCapabilities] extends [WaldeCaseCapability] ? {
  [K in keyof WaldeCaseOperationCapability]: WaldeCaseOperationCapability[K] extends TCapabilities
    ? WaldeCloudCaseOperations[K]
    : WaldeMissingPermission<WaldeCaseOperationCapability[K], 'case'>;
} : never;

/** One WhatsApp number of the stage, `this.cloud().whatsapp()`: everything on it needs the one capability, `send`. */
export type WaldeGrantedWhatsApp<TCapabilities extends WaldeWhatsAppCapability> = [TCapabilities] extends [never]
  ? { readonly [K in keyof WaldeCloudWhatsAppOperations]: WaldeMissingPermission<'send', 'whatsapp'> }
  : WaldeCloudWhatsAppOperations;

/** The Stripe account of the stage, `this.cloud().stripeAccount()`: its details need `read`. */
export type WaldeGrantedStripeAccount<TCapabilities extends WaldeStripeCapability> = 'read' extends TCapabilities
  ? WaldeCloudStripeAccountOperations
  : { readonly [K in keyof WaldeCloudStripeAccountOperations]: WaldeMissingPermission<'read', 'Stripe account'> };

/** The people who run Walde, `this.cloud().waldeStaff()`, typed by the handler's grants. */
export type WaldeGrantedStaff<TCapabilities extends WaldeStaffCapability> = [TCapabilities] extends [never]
  ? { readonly notify: WaldeMissingPermission<'notify', 'walde-staff'> }
  : WaldeCloudStaffOperations;

/** What the agents of the account used, `this.cloud().usage()`, typed by the handler's grants. */
export type WaldeGrantedUsage<TCapabilities extends WaldeUsageCapability> = [TCapabilities] extends [never]
  ? { readonly [K in keyof WaldeCloudUsageOperations]: WaldeMissingPermission<'read', 'usage'> }
  : WaldeCloudUsageOperations;

/**
 * The handler client type returned by `this.cloud()`. One client is
 * assignable to another exactly when it covers every grant triple of the
 * target, through the contravariant `[WALDE_CLOUD_GRANTS]` member; see the
 * note on the alias-free wrapper at the top of this file.
 */
export type WaldeGrantedCloud<TGrant extends WaldeAnyGrant> = [TGrant] extends [WaldeAnyGrant] ? {
  readonly [WALDE_CLOUD_GRANTS]: (triple: WaldeGrantTriples<TGrant>) => void;
  store<TStoreClass extends WaldeStoreClass>(
    this: [WaldeMatchingGrant<TGrant, 'store', TStoreClass>] extends [never]
      ? 'missing permission: add a grant of this store to readonly permissions'
      : unknown,
    storeClass: TStoreClass,
  ): WaldeGrantedStore<TStoreClass, WaldeGrantCapabilities<TGrant, 'store', TStoreClass>>;
  /**
   * A transaction across stores and documents: the callback builds 1 to 100
   * operations with `tx.store(Store)`, and the future commits every one or
   * none.
   */
  // The grant union is read from the client the call is made on (`this`),
  // never from `TGrant` directly: a parameter typed by `TGrant` would make a
  // client with more grants unassignable to a helper's narrower client type.
  transaction<TTransactionGrant extends WaldeAnyGrant = TGrant>(
    this: WaldeGrantedCloud<TTransactionGrant>,
    build: (tx: WaldeGrantedTransaction<TTransactionGrant>) => readonly WaldeStoreTransactionOperation[],
  ): WaldeStoreTransactionFuture;
  chart<TChartClass extends WaldeChartOfAccountsClass>(
    this: [WaldeMatchingGrant<TGrant, 'chart', TChartClass>] extends [never]
      ? 'missing permission: add a grant of this chart to readonly permissions'
      : unknown,
    chartClass: TChartClass,
  ): WaldeGrantedChart<TChartClass, WaldeGrantCapabilities<TGrant, 'chart', TChartClass>>;
  ledger<TLedgerClass extends WaldeLedgerClass>(
    this: [WaldeMatchingGrant<TGrant, 'ledger', TLedgerClass>] extends [never]
      ? 'missing permission: add a grant of this ledger to readonly permissions'
      : unknown,
    ledgerClass: TLedgerClass,
  ): WaldeGrantedLedger<WaldeGrantCapabilities<TGrant, 'ledger', TLedgerClass>>;
  files<TFilesClass extends WaldeFilesClass>(
    this: [WaldeMatchingGrant<TGrant, 'files', TFilesClass>] extends [never]
      ? 'missing permission: add a grant of this file store to readonly permissions'
      : unknown,
    filesClass: TFilesClass,
  ): WaldeGrantedFiles<WaldeGrantCapabilities<TGrant, 'files', TFilesClass>>;
  /**
   * One stream of a feed: the feed's class, and its parameters when it
   * declares any. `publish` sends a message to the browsers listening now.
   */
  feed<TFeedClass extends WaldeFeedClass>(
    this: [WaldeMatchingGrant<TGrant, 'feed', TFeedClass>] extends [never]
      ? 'missing permission: add a grant of this feed to readonly permissions'
      : unknown,
    feedClass: TFeedClass,
    ...params: WaldeFeedParamsArgument<TFeedClass>
  ): WaldeGrantedFeed<TFeedClass, WaldeGrantCapabilities<TGrant, 'feed', TFeedClass>>;
  // A site has one set of cases, so neither method takes a class, and an operation without a grant says what is missing.
  /** The cases of the site. A grant covers every one of them, so filter by `requester` when the answer is for a customer. */
  cases(): WaldeGrantedCases<WaldeGrantCapabilities<TGrant, 'case', typeof WaldeCases>>;
  /** One case, by the number people use or by its id. */
  case(address: CaseParams): WaldeGrantedCase<WaldeGrantCapabilities<TGrant, 'case', typeof WaldeCases>>;
  /** A WhatsApp number of the stage, by the name that the stage gives it. Without a name it is `default`. */
  whatsapp(params?: WhatsAppNumberParams): WaldeGrantedWhatsApp<WaldeGrantCapabilities<TGrant, 'whatsapp', typeof WaldeWhatsAppNumbers>>;
  /**
   * Stripe's own client for the account of the stage. It takes the class of
   * the package `stripe`, in the version that the project installed. A call
   * that needs a capability without a grant throws Stripe's
   * `StripePermissionError`.
   */
  stripe<TClient>(
    this: [WaldeMatchingGrant<TGrant, 'stripe', typeof WaldeStripeAccount>] extends [never]
      ? 'missing permission: add WaldeStripe.grant() to readonly permissions'
      : unknown,
    stripeClass: WaldeStripeClass<TClient>,
  ): TClient;
  /** Which Stripe account the stage uses, with the key that payment fields in a page need. */
  stripeAccount(): WaldeGrantedStripeAccount<WaldeGrantCapabilities<TGrant, 'stripe', typeof WaldeStripeAccount>>;
  /** The people who run Walde, for something that the application cannot handle alone. They are not the staff of the business. */
  waldeStaff(): WaldeGrantedStaff<WaldeGrantCapabilities<TGrant, 'walde-staff', typeof WaldeStaff>>;
  /** What the runs of agents used, in all projects of the account. */
  usage(): WaldeGrantedUsage<WaldeGrantCapabilities<TGrant, 'usage', typeof WaldeUsage>>;
  userPool<TPoolClass extends WaldeUserPoolClass>(
    this: [WaldeMatchingGrant<TGrant, 'user-pool', TPoolClass>] extends [never]
      ? 'missing permission: add a grant of this user pool to readonly permissions'
      : unknown,
    poolClass: TPoolClass,
  ): WaldeGrantedUserPoolFromBundle<
    TPoolClass,
    BuildUserPoolVerbBundle<TPoolClass, WaldeGrantCapabilities<TGrant, 'user-pool', TPoolClass>>
  >;
} : never;

/**
 * The handler client type helpers name in their parameter annotations:
 * `WaldeCloud<[typeof ArticlesRead]>` or
 * `WaldeCloud<[WaldeStoreGrant<typeof ArticlesStore, 'read'>]>`.
 */
export type WaldeCloud<TGrants extends readonly WaldeAnyGrant[]> = WaldeGrantedCloud<TGrants[number]>;
