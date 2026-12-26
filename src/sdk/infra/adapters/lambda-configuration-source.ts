import * as crypto from 'crypto';

import { Option, none, some } from '@/std';
import {
  CLOUD_SECRETS_BUNDLE_VERSION,
  WALDE_SECRETS_VARIABLE,
  siteSecretAad,
  siteSecretKeyParameterName,
  type CloudSecretsBundleV1,
} from '@/sdk/domain/entities/cloud-secrets-bundle';
import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import type { IConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';

export interface SsmParameterReader {
  getParameter(name: string): Promise<string | undefined>;
}

export interface LambdaConfigurationSourceOptions {
  readonly envProvider?: () => NodeJS.ProcessEnv;
  readonly ssmReaderFactory?: () => Promise<SsmParameterReader>;
}

function isParameterNotFound(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === 'ParameterNotFound' || error.message.includes('ParameterNotFound');
}

function isThrottlingError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = (error as { Code?: string; code?: string }).Code ?? (error as { code?: string }).code ?? '';
  return (
    error.name === 'ThrottlingException' ||
    code === 'ThrottlingException' ||
    error.message.includes('ThrottlingException') ||
    error.message.includes('Rate exceeded')
  );
}

/**
 * Production runtime configuration source for deployed Cloud API Lambdas.
 *
 * - Variables are read synchronously from `process.env`.
 * - Secrets are read from `WALDE_SECRETS` (AES-256-GCM ciphertext bundle) and
 *   decrypted in memory using site keys fetched once per execution environment
 *   from SSM Parameter Store.
 * - `@aws-sdk/client-ssm` is imported lazily on the first `loadSiteKeys()` call
 *   that actually needs a key, so handlers without secrets never load it.
 */
export class LambdaConfigurationSource implements IConfigurationSource {
  private readonly envProvider: () => NodeJS.ProcessEnv;
  private readonly ssmReaderFactory?: () => Promise<SsmParameterReader>;
  private readonly keysCache = new Map<number, Buffer>();
  private readonly inFlightLoads = new Map<number, Promise<Buffer>>();
  private ssmReaderPromise: Promise<SsmParameterReader> | null = null;
  private keysLoaded = false;

  constructor(options?: LambdaConfigurationSourceOptions) {
    this.envProvider = options?.envProvider ?? (() => process.env);
    this.ssmReaderFactory = options?.ssmReaderFactory;
  }

  readVariable(name: string): Option<string> {
    const raw = this.envProvider()[name];
    if (raw === undefined || raw === '') {
      return none();
    }
    return some(raw);
  }

  readSecret(name: string): Option<string> {
    if (!this.keysLoaded) {
      throw new WaldeConfigurationError(
        'Secret configuration has not been loaded yet. Await MakeWaldeCloud().load() before reading a secret.',
        { name },
      );
    }

    const bundle = this.parseBundle();
    if (bundle === null) {
      return none();
    }

    const tuple = bundle.s[name];
    if (tuple === undefined) {
      return none();
    }

    const keyVersion = tuple.length === 4 ? tuple[3] : bundle.k;
    const key = this.keysCache.get(keyVersion);
    if (key === undefined) {
      throw new WaldeSystemError(
        `Cannot decrypt secret "${name}": site encryption key version ${keyVersion} is not available.`,
        undefined,
        { name, keyVersion },
      );
    }

    const env = this.envProvider();
    const tenantId = env.WALDE_TENANT_ID ?? '';
    const siteId = env.WALDE_SITE_ID ?? '';
    if (tenantId === '' || siteId === '') {
      throw new WaldeConfigurationError(
        'WALDE_TENANT_ID and WALDE_SITE_ID are required to decrypt site secrets.',
      );
    }

    try {
      const iv = Buffer.from(tuple[0], 'base64');
      const ciphertext = Buffer.from(tuple[1], 'base64');
      const tag = Buffer.from(tuple[2], 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(siteSecretAad({ tenantId, siteId, name, keyVersion }));
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      return some(plaintext);
    } catch (error) {
      throw new WaldeSystemError(
        `Failed to decrypt secret "${name}" under site key version ${keyVersion}.`,
        error instanceof Error ? error : undefined,
        { name, keyVersion },
      );
    }
  }

  async loadSiteKeys(): Promise<void> {
    const bundle = this.parseBundle();
    if (bundle === null) {
      this.keysLoaded = true;
      return;
    }

    const entriesByVersion = new Map<number, string[]>();
    for (const [name, tuple] of Object.entries(bundle.s)) {
      const keyVersion = tuple.length === 4 ? tuple[3] : bundle.k;
      const list = entriesByVersion.get(keyVersion) ?? [];
      list.push(name);
      entriesByVersion.set(keyVersion, list);
    }

    if (entriesByVersion.size === 0) {
      this.keysLoaded = true;
      return;
    }

    const siteId = this.envProvider().WALDE_SITE_ID ?? '';
    if (siteId === '') {
      throw new WaldeConfigurationError(
        'WALDE_SITE_ID is not configured. Site secret decryption requires WALDE_SITE_ID.',
      );
    }

    const versionsToLoad: number[] = [];
    for (const keyVersion of entriesByVersion.keys()) {
      if (!this.keysCache.has(keyVersion)) {
        versionsToLoad.push(keyVersion);
      }
    }

    await Promise.all(
      versionsToLoad.map((keyVersion) =>
        this.loadSingleKey(siteId, keyVersion, entriesByVersion.get(keyVersion) ?? []),
      ),
    );
    this.keysLoaded = true;
  }

  private async loadSingleKey(
    siteId: string,
    keyVersion: number,
    secretNames: readonly string[],
  ): Promise<Buffer> {
    const cached = this.keysCache.get(keyVersion);
    if (cached !== undefined) {
      return cached;
    }

    const existing = this.inFlightLoads.get(keyVersion);
    if (existing !== undefined) {
      return await existing;
    }

    const loadPromise = (async (): Promise<Buffer> => {
      try {
        const keyBuffer = await this.fetchKeyFromSsm(siteId, keyVersion, secretNames);
        this.keysCache.set(keyVersion, keyBuffer);
        return keyBuffer;
      } finally {
        this.inFlightLoads.delete(keyVersion);
      }
    })();

    this.inFlightLoads.set(keyVersion, loadPromise);
    return await loadPromise;
  }

  private async fetchKeyFromSsm(
    siteId: string,
    keyVersion: number,
    secretNames: readonly string[],
  ): Promise<Buffer> {
    const reader = await this.getSsmReader();
    const parameterName = siteSecretKeyParameterName({ siteId, keyVersion });
    const entryList = secretNames.join(', ');

    let rawValue: string | undefined;
    try {
      rawValue = await reader.getParameter(parameterName);
    } catch (error) {
      if (isParameterNotFound(error)) {
        throw new WaldeSystemError(
          `Site secret key version ${keyVersion} is missing in Parameter Store for secret(s): ${entryList}.`,
          error instanceof Error ? error : undefined,
          { keyVersion, entries: secretNames },
        );
      }
      if (isThrottlingError(error)) {
        throw new WaldeSystemError(
          `Parameter Store throttled the read of the site key (version ${keyVersion}).`,
          error instanceof Error ? error : undefined,
          { keyVersion },
        );
      }
      throw new WaldeSystemError(
        `Failed to load site secret key version ${keyVersion} from Parameter Store.`,
        error instanceof Error ? error : undefined,
        { keyVersion },
      );
    }

    if (rawValue === undefined || rawValue === '') {
      throw new WaldeSystemError(
        `Site secret key version ${keyVersion} is missing in Parameter Store for secret(s): ${entryList}.`,
        undefined,
        { keyVersion, entries: secretNames },
      );
    }

    const decoded = Buffer.from(rawValue, 'base64');
    if (decoded.length !== 32) {
      throw new WaldeSystemError(
        `Site secret key version ${keyVersion} has invalid length.`,
        undefined,
        { keyVersion },
      );
    }
    return decoded;
  }

  private async getSsmReader(): Promise<SsmParameterReader> {
    if (this.ssmReaderPromise === null) {
      this.ssmReaderPromise = (async (): Promise<SsmParameterReader> => {
        try {
          return await this.createSsmReader();
        } catch (error) {
          this.ssmReaderPromise = null;
          throw error;
        }
      })();
    }
    return await this.ssmReaderPromise;
  }

  private async createSsmReader(): Promise<SsmParameterReader> {
    if (this.ssmReaderFactory !== undefined) {
      return await this.ssmReaderFactory();
    }

    const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm');
    const client = new SSMClient({
      retryMode: 'standard',
      maxAttempts: 5,
      requestHandler: {
        connectionTimeout: 2000,
        requestTimeout: 3000,
        // Without it the client only warns when the time is over, and goes on waiting.
        throwOnRequestTimeout: true,
      },
    });

    return {
      async getParameter(name: string): Promise<string | undefined> {
        const response = await client.send(
          new GetParameterCommand({
            Name: name,
            WithDecryption: true,
          }),
        );
        return response.Parameter?.Value;
      },
    };
  }

  private parseBundle(): CloudSecretsBundleV1 | null {
    const raw = this.envProvider()[WALDE_SECRETS_VARIABLE];
    if (raw === undefined || raw === '') {
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new WaldeSystemError('WALDE_SECRETS contains invalid JSON.', error instanceof Error ? error : undefined);
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new WaldeSystemError('WALDE_SECRETS is not a valid secrets bundle.', undefined);
    }

    const candidate = parsed as Partial<CloudSecretsBundleV1>;
    if (
      candidate.v !== CLOUD_SECRETS_BUNDLE_VERSION ||
      typeof candidate.k !== 'number' ||
      candidate.s === null ||
      typeof candidate.s !== 'object' ||
      Array.isArray(candidate.s)
    ) {
      throw new WaldeSystemError('WALDE_SECRETS does not match CloudSecretsBundleV1.', undefined);
    }

    return candidate as CloudSecretsBundleV1;
  }
}
