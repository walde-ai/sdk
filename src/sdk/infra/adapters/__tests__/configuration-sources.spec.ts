import * as crypto from 'crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';

import {
  CLOUD_SECRETS_BUNDLE_VERSION,
  WALDE_SECRETS_VARIABLE,
  siteSecretAad,
  siteSecretKeyParameterName,
} from '@/sdk/domain/entities/cloud-secrets-bundle';
import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import { LambdaConfigurationSource } from '@/sdk/infra/adapters/lambda-configuration-source';
import { LocalConfigurationSource } from '@/sdk/infra/adapters/local-configuration-source';

function encryptSecret(params: {
  key: Buffer;
  tenantId: string;
  siteId: string;
  name: string;
  keyVersion: number;
  plaintext: string;
}): [string, string, string] {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', params.key, iv);
  cipher.setAAD(siteSecretAad({
    tenantId: params.tenantId,
    siteId: params.siteId,
    name: params.name,
    keyVersion: params.keyVersion,
  }));
  const ciphertext = Buffer.concat([cipher.update(params.plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), ciphertext.toString('base64'), tag.toString('base64')];
}

describe('LambdaConfigurationSource', () => {
  it('reads variables synchronously and returns none for missing names', () => {
    const source = new LambdaConfigurationSource({
      envProvider: () => ({ API_BASE_URL: 'https://api.example.com' }),
    });
    const v1 = source.readVariable('API_BASE_URL');
    expect(v1.isSome()).toBe(true);
    expect(v1.isSome() ? v1.value : '').toBe('https://api.example.com');
    expect(source.readVariable('MISSING_VAR').isNone()).toBe(true);
  });

  it('refuses readSecret before loadSiteKeys has resolved', () => {
    const source = new LambdaConfigurationSource({
      envProvider: () => ({}),
    });
    expect(() => source.readSecret('TOKEN')).toThrow(WaldeConfigurationError);
  });

  it('loads versioned keys once, decrypts active and older-version secrets, and deduplicates concurrent loads', async () => {
    const tenantId = 'tenant-1';
    const siteId = 'site-1';
    const key1 = crypto.randomBytes(32);
    const key2 = crypto.randomBytes(32);
    const encActive = encryptSecret({ key: key2, tenantId, siteId, name: 'ACTIVE_SECRET', keyVersion: 2, plaintext: 'active-val' });
    const encOld = encryptSecret({ key: key1, tenantId, siteId, name: 'OLD_SECRET', keyVersion: 1, plaintext: 'old-val' });

    const bundle = {
      v: CLOUD_SECRETS_BUNDLE_VERSION,
      k: 2,
      s: {
        ACTIVE_SECRET: encActive,
        OLD_SECRET: [...encOld, 1],
      },
    };

    const getParameter = vi.fn(async (name: string) => {
      if (name === siteSecretKeyParameterName({ siteId, keyVersion: 1 })) {
        return key1.toString('base64');
      }
      if (name === siteSecretKeyParameterName({ siteId, keyVersion: 2 })) {
        return key2.toString('base64');
      }
      return undefined;
    });

    const source = new LambdaConfigurationSource({
      envProvider: () => ({
        WALDE_TENANT_ID: tenantId,
        WALDE_SITE_ID: siteId,
        [WALDE_SECRETS_VARIABLE]: JSON.stringify(bundle),
      }),
      ssmReaderFactory: async () => ({ getParameter }),
    });

    // Two concurrent loads deduplicate per version
    await Promise.all([source.loadSiteKeys(), source.loadSiteKeys()]);
    // Subsequent load uses cache
    await source.loadSiteKeys();

    expect(getParameter).toHaveBeenCalledTimes(2);
    const activeSec = source.readSecret('ACTIVE_SECRET');
    const oldSec = source.readSecret('OLD_SECRET');
    expect(activeSec.isSome() ? activeSec.value : '').toBe('active-val');
    expect(oldSec.isSome() ? oldSec.value : '').toBe('old-val');
    expect(source.readSecret('UNDECLARED').isNone()).toBe(true);
  });

  it('does not cache a failed load and reports throttling or missing key with WaldeSystemError', async () => {
    const tenantId = 'tenant-1';
    const siteId = 'site-1';
    const key1 = crypto.randomBytes(32);
    const enc = encryptSecret({ key: key1, tenantId, siteId, name: 'TOKEN', keyVersion: 1, plaintext: 'val' });
    const bundle = { v: 1, k: 1, s: { TOKEN: enc } };

    let attempt = 0;
    const getParameter = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        const err = new Error('Rate exceeded');
        err.name = 'ThrottlingException';
        throw err;
      }
      return key1.toString('base64');
    });

    const source = new LambdaConfigurationSource({
      envProvider: () => ({
        WALDE_TENANT_ID: tenantId,
        WALDE_SITE_ID: siteId,
        [WALDE_SECRETS_VARIABLE]: JSON.stringify(bundle),
      }),
      ssmReaderFactory: async () => ({ getParameter }),
    });

    await expect(source.loadSiteKeys()).rejects.toThrow(WaldeSystemError);
    await source.loadSiteKeys();
    const tok = source.readSecret('TOKEN');
    expect(tok.isSome() ? tok.value : '').toBe('val');
    expect(getParameter).toHaveBeenCalledTimes(2);
  });

  it('reports ParameterNotFound naming the secret and key version', async () => {
    const key1 = crypto.randomBytes(32);
    const enc = encryptSecret({ key: key1, tenantId: 't1', siteId: 's1', name: 'MY_SECRET', keyVersion: 3, plaintext: 'v' });
    const bundle = { v: 1, k: 3, s: { MY_SECRET: enc } };

    const source = new LambdaConfigurationSource({
      envProvider: () => ({
        WALDE_TENANT_ID: 't1',
        WALDE_SITE_ID: 's1',
        [WALDE_SECRETS_VARIABLE]: JSON.stringify(bundle),
      }),
      ssmReaderFactory: async () => ({
        async getParameter() {
          const err = new Error('ParameterNotFound');
          err.name = 'ParameterNotFound';
          throw err;
        },
      }),
    });

    await expect(source.loadSiteKeys()).rejects.toThrow(/version 3.*MY_SECRET/);
  });

  it('cuts a call to Parameter Store that gets no answer within three seconds, and makes it again', async () => {
    const key = crypto.randomBytes(32);
    const enc = encryptSecret({ key, tenantId: 't1', siteId: 's1', name: 'TOKEN', keyVersion: 1, plaintext: 'val' });
    let requests = 0;
    const server = createServer((_, response) => {
      requests += 1;
      if (requests > 1) {
        response.writeHead(200, { 'content-type': 'application/x-amz-json-1.1' }).end(JSON.stringify({ Parameter: { Value: key.toString('base64') } }));
      }
    });
    await new Promise<void>((listening) => { server.listen(0, '127.0.0.1', listening); });
    vi.stubEnv('AWS_REGION', 'eu-central-1');
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
    vi.stubEnv('AWS_ENDPOINT_URL_SSM', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    try {
      const source = new LambdaConfigurationSource({
        envProvider: () => ({ WALDE_TENANT_ID: 't1', WALDE_SITE_ID: 's1', [WALDE_SECRETS_VARIABLE]: JSON.stringify({ v: 1, k: 1, s: { TOKEN: enc } }) }),
      });

      await source.loadSiteKeys();

      const token = source.readSecret('TOKEN');
      expect(token.isSome() ? token.value : '').toBe('val');
      expect(requests).toBe(2);
    } finally {
      vi.unstubAllEnvs();
      server.closeAllConnections();
      await new Promise((closed) => { server.close(closed); });
    }
  }, 15_000);
});

describe('LocalConfigurationSource', () => {
  it('prefers local file values, falls back to shell env, and never mutates process.env', async () => {
    const env: NodeJS.ProcessEnv = { SHELL_ONLY: 'from-shell', OVERRIDDEN: 'from-shell' };
    const source = new LocalConfigurationSource({
      entries: new Map([
        ['LOCAL_ONLY', 'from-file'],
        ['OVERRIDDEN', 'from-file'],
      ]),
      localFilePath: 'dev/cloud/.env.local',
      envProvider: () => env,
    });

    await source.loadSiteKeys();
    const localOnly = source.readVariable('LOCAL_ONLY');
    const overridden = source.readSecret('OVERRIDDEN');
    const shellOnly = source.readVariable('SHELL_ONLY');
    expect(localOnly.isSome() ? localOnly.value : '').toBe('from-file');
    expect(overridden.isSome() ? overridden.value : '').toBe('from-file');
    expect(shellOnly.isSome() ? shellOnly.value : '').toBe('from-shell');
    expect(source.readSecret('MISSING').isNone()).toBe(true);
    expect(env.LOCAL_ONLY).toBeUndefined();
  });
});
