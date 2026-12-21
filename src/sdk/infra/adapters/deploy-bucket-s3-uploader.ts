import { promisify } from 'util';
import { gzip } from 'zlib';

import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

import { UiUploadCredentials } from '@/sdk/domain/entities';
import { DeployBucketCredentials } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import { IDeployBucketUploader, UploadDeployArtifactsInput, UploadDeployArtifactsResult } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import { S3ClientFactory } from '@/sdk/domain/ports/out/s3-client-factory';
import { debugLog } from '@/std';
import { WaldeSystemError } from '@/sdk/domain/errors';
import type { DeployManifest, DeployManifestStore, DeployManifestTask } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import type { CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';

/**
 * How many bundles are compressed and uploaded at once. It bounds the
 * uploader's sockets and the memory the gzip copies take.
 */
export const UPLOAD_CONCURRENCY = 4;

/** The gzip level of a compressed bundle: 7.5 MB to about 1.2 MB in under 100 ms. */
export const BUNDLE_GZIP_LEVEL = 6;

const gzipAsync = promisify(gzip);

/**
 * Runs `work` over `items` with at most `limit` in flight, starting them in
 * the order of `items`. The first failure rejects the whole run; the items
 * not started yet are not started.
 */
async function forEachBounded<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const item = items[next];
      next += 1;
      try {
        await work(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

export class DeployBucketS3Uploader implements IDeployBucketUploader {
  constructor(
    private readonly s3ClientFactory?: S3ClientFactory
  ) {}

  async upload(input: UploadDeployArtifactsInput): Promise<UploadDeployArtifactsResult> {
    // The manifest is assembled before anything reaches the bucket, so a
    // push that cannot be described uploads nothing. The manifest of
    // apiVersion 2026-12-21 carries the file stores with their settings, the ledgers, the charts of accounts and each store's settings (its sort key and
    // indexes included, the empty string standing for no sort key) and exported
    // schema (dropping the descriptor-only `exportComplete` flag), the user
    // pools with their identity providers and OAuth callback path, and, per task, its kind, its triggers of every kind, its merged `permissions`,
    // its `auth` rule and its environment entries. The descriptor holds one
    // entry per pushed file, so a bundle without one is a broken push rather
    // than a task without declarations.
    const manifest: DeployManifest = {
      apiVersion: '2026-12-21',
      stores: input.stores.map((store): DeployManifestStore => ({
        name: store.name,
        partitionKey: store.partitionKey,
        sortKey: store.sortKey,
        indexes: store.indexes.map((index) => ({ name: index.name, partitionKey: index.partitionKey, sortKey: index.sortKey })),
        terminationProtection: store.terminationProtection,
        schema: store.schema,
      })),
      charts: (input.charts ?? []).map((chart) => ({
        name: chart.name,
        terminationProtection: chart.terminationProtection,
        properties: {
          version: chart.properties.version,
          jsonSchema: chart.properties.jsonSchema,
          complete: chart.properties.complete,
        },
      })),
      ledgers: [...(input.ledgers ?? [])]
        .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
        .map((ledger) => ({ name: ledger.name, chart: ledger.chart, terminationProtection: ledger.terminationProtection })),
      files: [...(input.files ?? [])]
        .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
        .map((store) => ({
          name: store.name,
          access: store.access,
          accept: [...store.accept],
          maxSizeBytes: store.maxSizeBytes,
          terminationProtection: store.terminationProtection,
        })),
      userPools: input.userPools.map((pool) => ({
        name: pool.name,
        default: pool.default,
        selfSignUp: pool.selfSignUp,
        groups: pool.groups.map((group) => ({
          name: group.name,
          terminationProtection: group.terminationProtection,
        })),
        attributes: pool.attributes.map((attribute) => ({
          name: attribute.name,
          type: attribute.type,
          required: attribute.required,
        })),
        passwordPolicy: { ...pool.passwordPolicy },
        mfa: pool.mfa,
        terminationProtection: pool.terminationProtection,
        identityProviders: pool.identityProviders.map((provider) => ({
          kind: provider.kind,
          clientIdVariable: provider.clientIdVariable,
          clientSecretSecret: provider.clientSecretSecret,
        })),
        oauthCallbackPath: pool.oauthCallbackPath,
      })),
      tasks: input.bundles.map((bundle): DeployManifestTask => {
        const descriptor = input.tasks.find((task) => task.name === bundle.name);
        if (!descriptor) {
          throw new WaldeSystemError(`No descriptor entry matches the pushed bundle "${bundle.name}"`, undefined, {
            bundleName: bundle.name,
          });
        }
        return {
          name: bundle.name,
          kind: descriptor.kind,
          hash: bundle.hash,
          lambdaName: bundle.lambdaName,
          permissions: descriptor.permissions,
          auth: descriptor.auth,
          environment: [...(descriptor.environment ?? [])].sort((left, right) =>
            left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
          ),
          triggers: descriptor.triggers.map((trigger) => ({ ...trigger })),
        };
      }),
    };

    const client = this.createS3Client(input.credentials);

    const compress = input.credentials.bundleEncodings.includes('gzip');
    await forEachBounded(input.bundles, UPLOAD_CONCURRENCY, async (bundle: CloudTaskBundle): Promise<void> => {
      // `bundle.bundle` is a single self-contained JavaScript file produced by
      // esbuild (see BundleBuilder), the source artifact for a user task
      // Lambda. It is NOT a ZIP: the SDK only produces the source artifact, the
      // same way `packages/api/build-lambdas.js` produces
      // `dist/lambdas/<name>/index.js` for control-plane Lambdas. The
      // control-plane task Lambda manager is responsible
      // for packaging it into the Lambda `ZipFile` shape at deploy time, exactly
      // as CDK's `lambda.Code.fromAsset` packages the directory asset for
      // control-plane Lambdas. Keeping the artifact as raw JS keeps the SDK
      // decoupled from the Lambda runtime packaging contract. When the
      // platform's deploy inflates gzip, which its upload credentials say,
      // the bytes travel gzip and the deploy inflates them by their magic
      // bytes; the manifest's hash stays over the raw bundle either way.
      const key = `lambdas/${bundle.name}/bundle.js`;
      const body = compress
        ? await gzipAsync(bundle.bundle, { level: BUNDLE_GZIP_LEVEL })
        : bundle.bundle;
      await client.send(new PutObjectCommand({
        Bucket: input.credentials.bucketName,
        Key: key,
        Body: body,
        ContentType: compress ? 'application/gzip' : 'application/javascript',
      }));
      debugLog('Deploy bundle uploaded', {
        bucketName: input.credentials.bucketName,
        key,
        encoding: compress ? 'gzip' : 'raw',
        bundleBytes: bundle.bundle.length,
        uploadedBytes: body.length,
      });
    });

    // The manifest is the last write, after every bundle's PUT answered.
    const manifestUpload = await client.send(new PutObjectCommand({
      Bucket: input.credentials.bucketName,
      Key: 'deploy-manifest.json',
      Body: JSON.stringify(manifest, null, 2),
      ContentType: 'application/json',
    }));

    debugLog('Deploy manifest uploaded', {
      bucketName: input.credentials.bucketName,
      bundleCount: input.bundles.length,
      functionCount: manifest.tasks.length,
      taskCount: manifest.tasks.length,
      storeCount: manifest.stores.length,
      storeNames: manifest.stores.map(store => store.name),
      chartNames: manifest.charts.map(chart => chart.name),
      ledgerNames: manifest.ledgers.map(ledger => ledger.name),
      fileStoreNames: manifest.files.map(store => store.name),
      functionNames: manifest.tasks.map(task => task.name),
      manifestEtag: manifestUpload.ETag ?? '',
    });

    if (!manifestUpload.ETag) {
      throw new WaldeSystemError('Missing ETag after deploy manifest upload', undefined, {
        bucketName: input.credentials.bucketName,
      });
    }

    return { manifestEtag: manifestUpload.ETag };
  }

  private createS3Client(credentials: DeployBucketCredentials): S3Client {
    if (this.s3ClientFactory) {
      const uiUploadCredentials = new UiUploadCredentials(
        credentials.accessKeyId,
        credentials.secretAccessKey,
        credentials.sessionToken,
        new Date(Date.now() + 15 * 60 * 1000),
        credentials.region,
        credentials.bucketName
      );
      return this.s3ClientFactory.createS3Client(uiUploadCredentials) as S3Client;
    }

    return new S3Client({
      region: credentials.region,
      credentials: {
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
        sessionToken: credentials.sessionToken,
      },
    });
  }
}
