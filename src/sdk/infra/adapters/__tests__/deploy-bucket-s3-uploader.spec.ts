import { describe, expect, it } from 'vitest';

import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { DeployBucketCredentials } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import type { CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';
import { DeployBucketS3Uploader } from '@/sdk/infra/adapters/deploy-bucket-s3-uploader';
import type { DeployManifest } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import { WaldeSystemError } from '@/sdk/domain/errors';

interface CapturedPut {
  Bucket: string;
  Key: string;
  Body: unknown;
  ContentType?: string;
}

function capturingS3ClientFactory(): { factory: { createS3Client: () => unknown }; puts: CapturedPut[] } {
  const puts: CapturedPut[] = [];
  const client = {
    send: async (command: { input: CapturedPut }): Promise<{ ETag: string }> => {
      puts.push(command.input);
      return { ETag: `etag-${puts.length}` };
    },
  };
  return { factory: { createS3Client: (): unknown => client }, puts };
}

const CREDENTIALS: DeployBucketCredentials = {
  accessKeyId: 'ak',
  secretAccessKey: 'sk',
  sessionToken: 'st',
  bucketName: 'site-1-deploy',
  region: 'eu-central-1',
};

function bundle(name: string, lambdaName: string): CloudTaskBundle {
  return { name, lambdaName, hash: `sha256:${name}`, bundle: new TextEncoder().encode(`// ${name}`) };
}

function manifestOf(puts: CapturedPut[]): DeployManifest {
  const manifestPut = puts.find((put) => put.Key === 'deploy-manifest.json');
  if (!manifestPut) {
    throw new Error('no manifest was uploaded');
  }
  return JSON.parse(manifestPut.Body as string) as DeployManifest;
}

describe('DeployBucketS3Uploader', () => {
  it('writes the bundles unchanged and the manifest in the 2026-12-15 shape carrying kind, triggers, permissions and auth without read/write or exportComplete', async () => {
    const captured = capturingS3ClientFactory();
    const uploader = new DeployBucketS3Uploader(captured.factory as never);
    const leadSchema = {
      currentVersion: '2026-12-05',
      versionCount: 2,
      jsonSchema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { email: { type: 'string' } },
        required: ['email'],
        additionalProperties: false,
      },
    };

    const result = await uploader.upload({
      bundles: [bundle('contact-form', 'site-1-1a2b3c4d'), bundle('greet-api', 'site-1-5e6f7a8b')],
      credentials: CREDENTIALS,
      stores: [
        {
          name: 'leads',
          partitionKey: 'email',
          terminationProtection: true,
          schema: leadSchema,
          exportComplete: false,
        },
      ],
      userPools: [
        {
          name: 'users',
          default: true,
          selfSignUp: true,
          groups: [{ name: 'admin', terminationProtection: true }],
          attributes: [{ name: 'plan', type: 'string', required: false }],
          passwordPolicy: {
            minimumLength: 8,
            requireUppercase: true,
            requireLowercase: true,
            requireNumbers: true,
            requireSymbols: false,
          },
          mfa: 'optional',
          terminationProtection: true,
        },
      ],
      tasks: [
        {
          name: 'contact-form',
          kind: 'api',
          triggers: [{ kind: 'http-api', routeName: 'contact-form' }],
          permissions: [{ kind: 'store', name: 'leads', capabilities: ['read', 'write'] }],
          auth: PUBLIC_CLOUD_API_AUTH_RULE,
          environment: [
            { name: 'STRIPE_KEY', kind: 'secret', required: true },
            { name: 'API_URL', kind: 'variable', required: false },
          ],
        },
        {
          name: 'greet-api',
          kind: 'api',
          triggers: [{ kind: 'http-api', routeName: 'greet-api' }],
          permissions: [],
          auth: {
            mode: 'required',
            branches: [{ pool: 'users', rule: 'groups-any', values: ['admin'] }],
          },
        },
      ],
    });

    expect(result.manifestEtag).toBe('etag-3');
    expect(captured.puts.map((put) => put.Key)).toEqual([
      'lambdas/contact-form/bundle.js',
      'lambdas/greet-api/bundle.js',
      'deploy-manifest.json',
    ]);
    expect(captured.puts[0].Body).toBeInstanceOf(Uint8Array);
    expect(captured.puts[0].ContentType).toBe('application/javascript');

    const manifest = manifestOf(captured.puts);
    expect(manifest).toEqual({
      apiVersion: '2026-12-15',
      stores: [
        {
          name: 'leads',
          partitionKey: 'email',
          terminationProtection: true,
          schema: leadSchema,
        },
      ],
      userPools: [
        {
          name: 'users',
          default: true,
          selfSignUp: true,
          groups: [{ name: 'admin', terminationProtection: true }],
          attributes: [{ name: 'plan', type: 'string', required: false }],
          passwordPolicy: {
            minimumLength: 8,
            requireUppercase: true,
            requireLowercase: true,
            requireNumbers: true,
            requireSymbols: false,
          },
          mfa: 'optional',
          terminationProtection: true,
        },
      ],
      tasks: [
        {
          name: 'contact-form',
          kind: 'api',
          hash: 'sha256:contact-form',
          lambdaName: 'site-1-1a2b3c4d',
          permissions: [{ kind: 'store', name: 'leads', capabilities: ['read', 'write'] }],
          auth: PUBLIC_CLOUD_API_AUTH_RULE,
          environment: [
            { name: 'API_URL', kind: 'variable', required: false },
            { name: 'STRIPE_KEY', kind: 'secret', required: true },
          ],
          triggers: [{ kind: 'http-api', routeName: 'contact-form' }],
        },
        {
          name: 'greet-api',
          kind: 'api',
          hash: 'sha256:greet-api',
          lambdaName: 'site-1-5e6f7a8b',
          permissions: [],
          auth: {
            mode: 'required',
            branches: [{ pool: 'users', rule: 'groups-any', values: ['admin'] }],
          },
          environment: [],
          triggers: [{ kind: 'http-api', routeName: 'greet-api' }],
        },
      ],
    });
    expect('exportComplete' in manifest.stores[0]).toBe(false);
    expect('read' in manifest.stores[0]).toBe(false);
    expect('write' in manifest.stores[0]).toBe(false);
    expect(captured.puts.every((put) => put.Bucket === 'site-1-deploy')).toBe(true);
  });

  it('writes empty stores and userPools lists when the project declares none', async () => {
    const captured = capturingS3ClientFactory();
    await new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [bundle('greet-api', 'site-1-5e6f7a8b')],
      credentials: CREDENTIALS,
      stores: [],
      userPools: [],
      tasks: [{ name: 'greet-api', kind: 'api', triggers: [{ kind: 'http-api', routeName: 'greet-api' }], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE }],
    });
    const manifest = manifestOf(captured.puts);
    expect(manifest.apiVersion).toBe('2026-12-15');
    expect(manifest.stores).toEqual([]);
    expect(manifest.userPools).toEqual([]);
    expect(manifest.tasks).toEqual([
      {
        name: 'greet-api',
        kind: 'api',
        hash: 'sha256:greet-api',
        lambdaName: 'site-1-5e6f7a8b',
        permissions: [],
        auth: PUBLIC_CLOUD_API_AUTH_RULE,
        environment: [],
        triggers: [{ kind: 'http-api', routeName: 'greet-api' }],
      },
    ]);
  });

  it('refuses a bundle with no descriptor entry instead of inventing an empty one', async () => {
    const captured = capturingS3ClientFactory();
    const attempt = new DeployBucketS3Uploader(captured.factory as never).upload({
      bundles: [bundle('orphan-api', 'site-1-00000000')],
      credentials: CREDENTIALS,
      stores: [],
      userPools: [],
      tasks: [],
    });
    await expect(attempt).rejects.toBeInstanceOf(WaldeSystemError);
    await expect(attempt).rejects.toThrow(/orphan-api/);
    expect(captured.puts).toEqual([]);
  });
});
