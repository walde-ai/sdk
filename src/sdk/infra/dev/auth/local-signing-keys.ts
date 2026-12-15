import {
  type JsonWebKey,
  type KeyObject,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
} from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';

export const LOCAL_SIGNING_KEYS_API_VERSION = '2026-12-12' as const;

export interface LocalPublicJwk {
  readonly kty: 'RSA';
  readonly alg: 'RS256';
  readonly use: 'sig';
  readonly kid: string;
  readonly n: string;
  readonly e: string;
}

export interface LocalJwksDocument {
  readonly keys: readonly [LocalPublicJwk, LocalPublicJwk];
}

export interface LocalSigningKeyMaterial {
  readonly kid: string;
  readonly publicJwk: LocalPublicJwk;
  readonly publicKey: KeyObject;
  readonly privateKey: KeyObject;
}

interface StoredKeyEntryV1 {
  readonly kid: string;
  readonly publicJwk: LocalPublicJwk;
  readonly privateJwk: JsonWebKey;
}

interface StoredSigningKeysFileV1 {
  readonly apiVersion: typeof LOCAL_SIGNING_KEYS_API_VERSION;
  readonly idKey: StoredKeyEntryV1;
  readonly accessKey: StoredKeyEntryV1;
}

export interface LocalSigningKeysParams {
  readonly localUserPoolRoot: string;
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

/**
 * RFC 7638 Section 3.2 JWK thumbprint for an RSA key: base64url(SHA-256) of
 * canonical JSON `{"e":"<e>","kty":"RSA","n":"<n>"}` with no whitespace.
 */
function computeRfc7638RsaThumbprint(n: string, e: string): string {
  const canonical = JSON.stringify({ e, kty: 'RSA', n });
  return createHash('sha256').update(canonical, 'utf8').digest('base64url');
}

function generateRsaKeyEntry(): StoredKeyEntryV1 {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const exportedPublic = publicKey.export({ format: 'jwk' });
  const exportedPrivate = privateKey.export({ format: 'jwk' });
  const n = exportedPublic.n;
  const e = exportedPublic.e;
  if (typeof n !== 'string' || typeof e !== 'string') {
    throw new Error('Failed to export RSA public JWK parameters n and e.');
  }
  const kid = computeRfc7638RsaThumbprint(n, e);
  return {
    kid,
    publicJwk: {
      kty: 'RSA',
      alg: 'RS256',
      use: 'sig',
      kid,
      n,
      e,
    },
    privateJwk: exportedPrivate,
  };
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await fs.rename(tmpPath, filePath);
  } catch (error) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

function hydrateKey(entry: StoredKeyEntryV1): LocalSigningKeyMaterial {
  const publicKey = createPublicKey({ key: entry.publicJwk as unknown as JsonWebKey, format: 'jwk' });
  const privateKey = createPrivateKey({ key: entry.privateJwk, format: 'jwk' });
  return {
    kid: entry.kid,
    publicJwk: Object.freeze({ ...entry.publicJwk }),
    publicKey,
    privateKey,
  };
}

/**
 * Owns `<localUserPoolRoot>/<pool>/auth/signing-keys.json` holding two 2048-bit
 * RSA key pairs (one for ID tokens, one for access tokens) with RFC 7638
 * base64url JWK thumbprint `kid`s. Serves `GET /_walde/auth/<pool>/.well-known/jwks.json`
 * and exposes `jwks(pool)` in process for Part 4's local `WaldeApiHandler`.
 */
export class LocalSigningKeys {
  constructor(private readonly params: LocalSigningKeysParams) {}

  async ensurePoolKeys(pool: string): Promise<{
    readonly idKey: LocalSigningKeyMaterial;
    readonly accessKey: LocalSigningKeyMaterial;
  }> {
    const filePath = this.signingKeysPath(pool);
    const existing = await this.readFileIfPresent(filePath);
    if (existing !== null) {
      return {
        idKey: hydrateKey(existing.idKey),
        accessKey: hydrateKey(existing.accessKey),
      };
    }

    const created: StoredSigningKeysFileV1 = {
      apiVersion: LOCAL_SIGNING_KEYS_API_VERSION,
      idKey: generateRsaKeyEntry(),
      accessKey: generateRsaKeyEntry(),
    };
    await writeJsonAtomic(filePath, created);
    return {
      idKey: hydrateKey(created.idKey),
      accessKey: hydrateKey(created.accessKey),
    };
  }

  async jwks(pool: string): Promise<LocalJwksDocument> {
    const keys = await this.ensurePoolKeys(pool);
    return Object.freeze({
      keys: Object.freeze([keys.idKey.publicJwk, keys.accessKey.publicJwk]) as readonly [
        LocalPublicJwk,
        LocalPublicJwk,
      ],
    });
  }

  async getSigningKey(pool: string, use: 'id' | 'access'): Promise<LocalSigningKeyMaterial> {
    const keys = await this.ensurePoolKeys(pool);
    return use === 'id' ? keys.idKey : keys.accessKey;
  }

  private signingKeysPath(pool: string): string {
    return path.join(this.params.localUserPoolRoot, pool, 'auth', 'signing-keys.json');
  }

  private async readFileIfPresent(filePath: string): Promise<StoredSigningKeysFileV1 | null> {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredSigningKeysFileV1>;
      if (
        parsed.apiVersion !== LOCAL_SIGNING_KEYS_API_VERSION ||
        parsed.idKey === undefined ||
        parsed.accessKey === undefined
      ) {
        return null;
      }
      return parsed as StoredSigningKeysFileV1;
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }
}
