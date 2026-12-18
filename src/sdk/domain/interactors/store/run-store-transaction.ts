import { Result, err, ok } from '@/std';
import { WaldeStoreContentionError, WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreConditionNode } from '@/sdk/domain/entities/store-condition';
import { bigintReplacer } from '@/sdk/domain/entities/store-definition';
import type { StoreDefinition, StoreKey, StoreTable } from '@/sdk/domain/entities/store-definition';
import { STORE_TRANSACTION_RETRY, storeTransactionBackoffMs } from '@/sdk/domain/entities/store-transaction-retry';
import type { StoreTransactionRetryPolicy } from '@/sdk/domain/entities/store-transaction-retry';
import type { WaldeStoreCapability } from '@/sdk/domain/entities/store-grant';
import type {
  IStoreTransactionEngine,
  StoreTransactionEngineOutcome,
  StoreTransactionOperation,
} from '@/sdk/domain/ports/out/store-engine';
import type { StoreTransactionOutcome, StoreTransactionReason } from '@/sdk/domain/ports/in/store-operations';
import { guardStoreAccess } from './guard-store-access';
import type { StoreOperationDependencies } from './resolve-store-engine';

/** The most operations one transaction holds, as DynamoDB allows. */
export const STORE_TRANSACTION_MAX_OPERATIONS = 100;

/** The most bytes the documents of one transaction hold together, as DynamoDB allows. */
export const STORE_TRANSACTION_MAX_BYTES = 4 * 1024 * 1024;

export type { StoreTransactionOutcome, StoreTransactionReason };

/**
 * One operation of a handler's transaction as the builder resolved it: the
 * store's definition and the operation's data, not yet validated.
 */
export type StoreTransactionRequest =
  | { readonly kind: 'create' | 'put'; readonly definition: StoreDefinition; readonly document: unknown }
  | {
    readonly kind: 'update';
    readonly definition: StoreDefinition;
    readonly key: StoreKey;
    readonly set: unknown;
    readonly add: unknown;
    readonly when?: StoreConditionNode;
  }
  | { readonly kind: 'delete'; readonly definition: StoreDefinition; readonly key: StoreKey }
  | { readonly kind: 'check'; readonly definition: StoreDefinition; readonly key: StoreKey; readonly when: StoreConditionNode };

/** The capability each kind of transaction operation needs on its store. */
export const STORE_TRANSACTION_CAPABILITY: Readonly<Record<StoreTransactionRequest['kind'], WaldeStoreCapability>> = Object.freeze({
  create: 'write',
  put: 'write',
  update: 'write',
  delete: 'write',
  check: 'read',
});

export interface StoreTransactionRetryDependencies {
  /** The retry policy; `STORE_TRANSACTION_RETRY` by default. */
  policy?: StoreTransactionRetryPolicy;
  /** Waits a number of milliseconds; a timer by default, injectable for tests. */
  sleep?: (milliseconds: number) => Promise<void>;
  /** Answers a number in [0, 1); `Math.random` by default. */
  random?: () => number;
}

export interface RunStoreTransactionDependencies extends StoreOperationDependencies, StoreTransactionRetryDependencies {}

const defaultSleep = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * Run engine operations as one transaction, retrying while DynamoDB cancels
 * it for conflicts with other transactions in flight: up to the policy's
 * attempts, with full-jitter backoff between them, then
 * `WaldeStoreContentionError`. A cancellation without a conflict is
 * answered at once, with `conflict` never among its reasons. Module kinds
 * built on stores run their internal transactions through this function too.
 */
export async function transactStoreOperationsWithRetry(
  engine: IStoreTransactionEngine,
  operations: readonly StoreTransactionOperation[],
  dependencies: StoreTransactionRetryDependencies = {},
): Promise<Result<StoreTransactionOutcome, WaldeError>> {
  const policy = dependencies.policy ?? STORE_TRANSACTION_RETRY;
  const sleep = dependencies.sleep ?? defaultSleep;
  const random = dependencies.random ?? Math.random;

  let last: StoreTransactionEngineOutcome | null = null;
  for (let attempt = 0; attempt < policy.attempts; attempt += 1) {
    if (attempt > 0) {
      await sleep(storeTransactionBackoffMs(policy, attempt - 1, random));
    }
    const result = await engine.transact(operations);
    if (result.isErr()) {
      return err(result.unwrapErr());
    }
    last = result.unwrap();
    if (last.outcome === 'committed') {
      return ok({ outcome: 'committed' });
    }
    if (!last.reasons.includes('conflict')) {
      return ok({ outcome: 'cancelled', reasons: last.reasons.map((reason) => (reason === 'conflict' ? 'none' : reason)) });
    }
  }

  const stores = [...new Set(operations.map((operation) => operation.table.name))];
  return err(new WaldeStoreContentionError(
    `The transaction over the store${stores.length === 1 ? '' : 's'} "${stores.join('", "')}" was cancelled by conflicting transactions on the same documents ${policy.attempts} times in a row; nothing was written. Retry later, or spread the writes over more documents.`,
    {
      attempts: policy.attempts,
      stores,
      reasons: last !== null && last.outcome === 'cancelled' ? last.reasons : [],
    },
  ));
}

function documentIdentity(table: StoreTable, key: StoreKey): string {
  return JSON.stringify([table.resourceKind, table.name, key.value, key.sort?.value ?? null]);
}

/**
 * Run a handler's transaction: guard every operation with the capability it
 * needs on its store, validate it as its single form would be (documents
 * against the current schema version, keys, update values), refuse two
 * operations on one document, fewer than one or more than 100 operations,
 * or documents over 4 MB together, before any AWS call; then commit through
 * the transaction engine with `transactStoreOperationsWithRetry`.
 */
export class RunStoreTransaction {
  constructor(private readonly dependencies: RunStoreTransactionDependencies) {}

  async execute(requests: readonly StoreTransactionRequest[]): Promise<Result<StoreTransactionOutcome, WaldeError>> {
    if (requests.length < 1 || requests.length > STORE_TRANSACTION_MAX_OPERATIONS) {
      return err(new WaldeValidationError(
        `A store transaction holds 1 to ${STORE_TRANSACTION_MAX_OPERATIONS} operations; this one holds ${requests.length}.`,
        { operations: requests.length },
      ));
    }

    for (const request of requests) {
      const refused = guardStoreAccess({
        definition: request.definition,
        capability: STORE_TRANSACTION_CAPABILITY[request.kind],
        grants: this.dependencies.grants,
      });
      if (refused !== null) {
        return err(refused);
      }
    }

    const operations: StoreTransactionOperation[] = [];
    const seen = new Map<string, number>();
    let bytes = 0;
    for (const [position, request] of requests.entries()) {
      const operation = this.toOperation(request, position);
      if (operation.isErr()) {
        return err(operation.unwrapErr());
      }
      const prepared = operation.unwrap();
      const identity = documentIdentity(prepared.table, prepared.key);
      const earlier = seen.get(identity);
      if (earlier !== undefined) {
        return err(new WaldeValidationError(
          `A store transaction targets each document once, but operations ${earlier + 1} and ${position + 1} both target the document keyed ${request.definition.describeKey(prepared.key)} of the store "${request.definition.name}".`,
          { store: request.definition.name, operations: [earlier + 1, position + 1] },
        ));
      }
      seen.set(identity, position);
      bytes += operationBytes(prepared);
      operations.push(prepared);
    }
    if (bytes > STORE_TRANSACTION_MAX_BYTES) {
      return err(new WaldeValidationError(
        `A store transaction's documents hold at most ${STORE_TRANSACTION_MAX_BYTES} bytes together; this one holds ${bytes}.`,
        { bytes, maxBytes: STORE_TRANSACTION_MAX_BYTES },
      ));
    }

    const engine = await this.dependencies.engineFactory.transactionEngine();
    if (engine.isErr()) {
      return err(engine.unwrapErr());
    }
    return await transactStoreOperationsWithRetry(engine.unwrap(), operations, this.dependencies);
  }

  private toOperation(request: StoreTransactionRequest, position: number): Result<StoreTransactionOperation, WaldeError> {
    const table = request.definition.table;
    switch (request.kind) {
      case 'create':
      case 'put': {
        const attributes = request.definition.validateWrite(request.document);
        if (attributes.isErr()) {
          return err(attributes.unwrapErr());
        }
        let key: StoreKey;
        try {
          key = request.definition.keyOfDocument(attributes.value);
        } catch (error) {
          if (error instanceof WaldeValidationError) {
            return err(error);
          }
          throw error;
        }
        return ok({ kind: request.kind, table, key, attributes: attributes.value });
      }
      case 'update': {
        const prepared = request.definition.validateUpdate({ set: request.set, add: request.add });
        if (prepared.isErr()) {
          return err(prepared.unwrapErr());
        }
        return ok({ kind: 'update', table, key: request.key, set: prepared.value.set, add: prepared.value.add, when: request.when });
      }
      case 'delete':
        return ok({ kind: 'delete', table, key: request.key });
      case 'check':
        if (request.when === undefined) {
          return err(new WaldeValidationError(
            `Operation ${position + 1} of the transaction checks a document of the store "${request.definition.name}" without a condition: chain .when(...) on .check(key).`,
            { store: request.definition.name, operation: position + 1 },
          ));
        }
        return ok({ kind: 'check', table, key: request.key, when: request.when });
    }
  }
}

function operationBytes(operation: StoreTransactionOperation): number {
  const payload = operation.kind === 'create' || operation.kind === 'put'
    ? operation.attributes
    : operation.kind === 'update'
      ? { ...operation.set, ...operation.add }
      : {};
  return new TextEncoder().encode(JSON.stringify(payload, bigintReplacer) ?? '').length;
}
