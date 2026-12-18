import { Future, Result } from '@/std';

import type { SiteStoreDocument } from '@/sdk/domain/entities/site-store';
import { STORE_KEY_MAX_BYTES } from '@/sdk/domain/entities/store-definition';
import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { StoreAdminRepository } from '@/sdk/domain/ports/out/store-admin-repository';

import { SiteStoreItemFuture } from './site-store-item-future';
import { SiteStorePutFuture } from './site-store-put-future';
import { SiteStoreScanFuture } from './site-store-scan-future';

export interface SiteStoreFutureParams {
  readonly storeAdminRepo: StoreAdminRepository;
  readonly siteId: string;
  readonly storeName: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export class SiteStoreFuture extends Future<never, never> {
  private readonly storeAdminRepo: StoreAdminRepository;
  private readonly siteId: string;
  private readonly storeName: string;

  constructor(params: SiteStoreFutureParams) {
    super({ parent: undefined as never });
    this.storeAdminRepo = params.storeAdminRepo;
    this.siteId = params.siteId;
    this.storeName = params.storeName;
  }

  scan(): SiteStoreScanFuture {
    return new SiteStoreScanFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
      storeName: this.storeName,
    });
  }

  put(document: SiteStoreDocument): SiteStorePutFuture {
    if (!isPlainObject(document)) {
      throw new WaldeValidationError(
        `Store "${this.storeName}" put() requires a plain JSON object document.`,
        { storeName: this.storeName },
      );
    }
    return new SiteStorePutFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
      storeName: this.storeName,
      document,
    });
  }

  /**
   * Address one document by its key: an object of one attribute (the
   * partition key) for a store without a sort key, or of two (the partition
   * and the sort key) for a store with one. The server checks the attribute
   * names against the store; this checks the shape and each value's bound.
   */
  item(key: Record<string, string>): SiteStoreItemFuture {
    if (!isPlainObject(key)) {
      throw new WaldeValidationError(
        `Store "${this.storeName}" item() requires a key object with one property, or two for a store with a sort key.`,
        { storeName: this.storeName },
      );
    }
    const propertyNames = Object.keys(key);
    if (propertyNames.length < 1 || propertyNames.length > 2) {
      throw new WaldeValidationError(
        `Store "${this.storeName}" item() requires a key object with one property, or two for a store with a sort key; received ${propertyNames.length}.`,
        { storeName: this.storeName, receivedProperties: propertyNames },
      );
    }
    const validated: Record<string, string> = {};
    for (const keyName of propertyNames) {
      const keyValue = key[keyName];
      if (typeof keyValue !== 'string' || keyValue.length === 0) {
        throw new WaldeValidationError(
          `Store "${this.storeName}" item() requires key "${keyName}" to be a non-empty string.`,
          { storeName: this.storeName, keyName },
        );
      }
      const bytes = utf8ByteLength(keyValue);
      if (bytes > STORE_KEY_MAX_BYTES) {
        throw new WaldeValidationError(
          `Store "${this.storeName}" item() requires key "${keyName}" to be at most ${STORE_KEY_MAX_BYTES} UTF-8 bytes; received ${bytes}.`,
          { storeName: this.storeName, keyName, bytes },
        );
      }
      validated[keyName] = keyValue;
    }

    return new SiteStoreItemFuture({
      storeAdminRepo: this.storeAdminRepo,
      siteId: this.siteId,
      storeName: this.storeName,
      key: validated,
    });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteStoreFuture is a navigation future and cannot be resolved directly. Call .scan(), .put(document), or .item(key).');
  }
}
