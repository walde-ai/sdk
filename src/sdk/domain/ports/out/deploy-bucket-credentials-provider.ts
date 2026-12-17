/**
 * An encoding of a `lambdas/<task>/bundle.js` object the deploy can read:
 * `raw`, the bundle's bytes, or `gzip`, which the deploy inflates by the
 * gzip magic bytes before packaging it.
 */
export type BundleEncoding = 'raw' | 'gzip';

export interface DeployBucketCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  bucketName: string;
  region: string;
  /**
   * Every encoding of a bundle object the platform's deploy accepts. Always
   * carries `raw`; `['raw']` when the API predates the member.
   */
  bundleEncodings: readonly BundleEncoding[];
}

export interface IDeployBucketCredentialsProvider {
  request(siteId: string): Promise<DeployBucketCredentials>;
}
