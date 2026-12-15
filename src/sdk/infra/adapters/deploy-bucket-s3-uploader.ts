import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

import { UiUploadCredentials } from '@/sdk/domain/entities';
import { DeployBucketCredentials } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import { IDeployBucketUploader, UploadDeployArtifactsInput, UploadDeployArtifactsResult } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import { S3ClientFactory } from '@/sdk/domain/ports/out/s3-client-factory';
import { debugLog } from '@/std';
import { WaldeSystemError } from '@/sdk/domain/errors';
import type { DeployManifest, DeployManifestStore, DeployManifestTask } from '@/sdk/domain/ports/out/deploy-bucket-uploader';

export class DeployBucketS3Uploader implements IDeployBucketUploader {
  constructor(
    private readonly s3ClientFactory?: S3ClientFactory
  ) {}

  async upload(input: UploadDeployArtifactsInput): Promise<UploadDeployArtifactsResult> {
    // The manifest is assembled before anything reaches the bucket, so a
    // push that cannot be described uploads nothing. The manifest of
    // apiVersion 2026-12-15 carries each store's settings and exported
    // schema (dropping the descriptor-only `exportComplete` flag), the user
    // pools, and, per task, its kind, its triggers, its merged `permissions`,
    // its `auth` rule and its environment entries. The descriptor holds one
    // entry per pushed file, so a bundle without one is a broken push rather
    // than a task without declarations.
    const manifest: DeployManifest = {
      apiVersion: '2026-12-15',
      stores: input.stores.map((store): DeployManifestStore => ({
        name: store.name,
        partitionKey: store.partitionKey,
        terminationProtection: store.terminationProtection,
        schema: store.schema,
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

    for (const bundle of input.bundles) {
      // `bundle.bundle` is a single self-contained JavaScript file produced by
      // esbuild (see BundleBuilder), the source artifact for a user task
      // Lambda. It is NOT a ZIP: the SDK only produces the source artifact, the
      // same way `packages/api/build-lambdas.js` produces
      // `dist/lambdas/<name>/index.js` for control-plane Lambdas. The
      // control-plane task Lambda manager is responsible
      // for packaging it into the Lambda `ZipFile` shape at deploy time, exactly
      // as CDK's `lambda.Code.fromAsset` packages the directory asset for
      // control-plane Lambdas. Keeping the artifact as raw JS keeps the SDK
      // decoupled from the Lambda runtime packaging contract.
      const key = `lambdas/${bundle.name}/bundle.js`;
      await client.send(new PutObjectCommand({
        Bucket: input.credentials.bucketName,
        Key: key,
        Body: bundle.bundle,
        ContentType: 'application/javascript',
      }));
    }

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
