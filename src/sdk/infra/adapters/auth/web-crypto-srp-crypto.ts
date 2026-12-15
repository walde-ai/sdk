import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { ISrpCrypto } from '@/sdk/domain/ports/out/srp-crypto';

function toOwnedUint8Array(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
  copy.set(data);
  return copy;
}

/**
 * Web Crypto implementation of `ISrpCrypto` backed by `globalThis.crypto`.
 * Runs identically in modern browsers and Node 20+ with zero external
 * dependencies.
 */
export class WebCryptoSrpCrypto implements ISrpCrypto {
  private readonly cryptoApi: Crypto;

  constructor(cryptoApi?: Crypto) {
    const resolved = cryptoApi ?? globalThis.crypto;
    if (resolved === undefined || resolved.subtle === undefined) {
      throw new WaldeConfigurationError(
        'Web Crypto API (globalThis.crypto.subtle) is required for SRP authentication.',
      );
    }
    this.cryptoApi = resolved;
  }

  async sha256(data: Uint8Array): Promise<Uint8Array> {
    const digest = await this.cryptoApi.subtle.digest('SHA-256', toOwnedUint8Array(data));
    return new Uint8Array(digest);
  }

  async hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
    const cryptoKey = await this.cryptoApi.subtle.importKey(
      'raw',
      toOwnedUint8Array(key),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signature = await this.cryptoApi.subtle.sign('HMAC', cryptoKey, toOwnedUint8Array(data));
    return new Uint8Array(signature);
  }

  randomBytes(length: number): Uint8Array {
    const bytes = new Uint8Array(length);
    this.cryptoApi.getRandomValues(bytes);
    return bytes;
  }
}
