import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreAttributes, StoreDefinition, StoreKey } from '@/sdk/domain/entities/store-definition';

/**
 * One scan call as the engine port takes it: the most items a page may hold,
 * or none for a page bounded by the page size alone, and the cursor a
 * previous page returned, or none to start at the beginning.
 */
export interface StoreEngineScan {
  limit?: number;
  cursor?: string;
}

/**
 * One page of a scan: the items' attributes and the cursor the next page
 * resumes from, the empty string on the last page.
 */
export interface StoreEnginePage {
  items: StoreAttributes[];
  nextCursor: string;
}

/**
 * The engine port: the four operations a store's documents go through, in
 * plain data. A key is the pair of the attribute name and the string value; a
 * document is a map of attribute names to JSON values. `put` replaces the
 * document that carries the same key, `get` answers the document or its
 * absence, `delete` succeeds on a missing key, and `scan` answers one page of
 * at most `limit` items, or of items reaching the engine's page size. No
 * schema logic lives below this port, which is what lets two engines share
 * one validation layer.
 */
export interface IStoreEngine {
  put(key: StoreKey, attributes: StoreAttributes): Promise<Result<void, WaldeError>>;
  get(key: StoreKey): Promise<Result<Option<StoreAttributes>, WaldeError>>;
  delete(key: StoreKey): Promise<Result<void, WaldeError>>;
  scan(input: StoreEngineScan): Promise<Result<StoreEnginePage, WaldeError>>;
}

/**
 * The port that resolves the engine of a store definition: in a Lambda the
 * table's engine, under `walde dev` the local one. A factory may refuse a
 * definition — a store the environment does not know, a missing site id —
 * and answers with the configuration error that says why.
 */
export interface IStoreEngineFactory {
  engineOf(definition: StoreDefinition): Promise<Result<IStoreEngine, WaldeError>>;
}
