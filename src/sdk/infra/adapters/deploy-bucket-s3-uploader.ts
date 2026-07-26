import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

import { UiUploadCredentials } from '@/sdk/domain/entities';
import { DeployBucketCredentials } from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import { IDeployBucketUploader, UploadDeployArtifactsInput, UploadDeployArtifactsResult } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import { S3ClientFactory } from '@/sdk/domain/ports/out/s3-client-factory';
import { debugLog } from '@/std';
import { WaldeSystemError } from '@/sdk/domain/errors';

export class DeployBucketS3Uploader implements IDeployBucketUploader {
  constructor(
    private readonly s3ClientFactory?: S3ClientFactory
  ) {}

  async upload(input: UploadDeployArtifactsInput): Promise<UploadDeployArtifactsResult> {
    const client = this.createS3Client(input.credentials);

    for (const bundle of input.bundles) {
      // `bundle.bundle` is a single self-contained JavaScript file produced by
      // esbuild (see BundleBuilder), the source artifact for a user cloud API
      // Lambda. It is NOT a ZIP: the SDK only produces the source artifact, the
      // same way `packages/api/build-lambdas.js` produces
      // `dist/lambdas/<name>/index.js` for control-plane Lambdas. The
      // control-plane Lambda manager (`CloudApiLambdaManagerAWS`) is responsible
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

    const manifest = {
      apiVersion: '2026-06-06' as const,
      functions: input.bundles.map(bundle => ({
        name: bundle.name,
        hash: bundle.hash,
        lambdaName: bundle.lambdaName,
      })),
    };

    const manifestUpload = await client.send(new PutObjectCommand({
      Bucket: input.credentials.bucketName,
      Key: 'deploy-manifest.json',
      Body: JSON.stringify(manifest, null, 2),
      ContentType: 'application/json',
    }));

    debugLog('Deploy manifest uploaded', {
      bucketName: input.credentials.bucketName,
      bundleCount: input.bundles.length,
      functionCount: manifest.functions.length,
      functionNames: manifest.functions.map(fn => fn.name),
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
