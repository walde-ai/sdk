import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import {
  BundleEncoding,
  DeployBucketCredentials,
  IDeployBucketCredentialsProvider,
} from '@/sdk/domain/ports/out/deploy-bucket-credentials-provider';
import { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';

interface CloudApiUploadCredentialsResponse {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  bucketName: string;
  region: string;
  /** Added with the gzip upload; an older API sends none. */
  bundleEncodings?: BundleEncoding[];
}

export class WriterApiCloudApiUploadCredentialsRepo implements IDeployBucketCredentialsProvider {
  constructor(private readonly backend: BackendCommunication) {}

  async request(siteId: string): Promise<DeployBucketCredentials> {
    let response: CloudApiUploadCredentialsResponse;
    try {
      response = await this.backend.post<CloudApiUploadCredentialsResponse>(
        `/v1/sites/${siteId}/request-cloud-api-upload`,
        {}
      );
    } catch (error) {
      throw new WaldeUnexpectedError('Failed to request cloud API deploy upload credentials', error as Error);
    }
    return {
      accessKeyId: response.accessKeyId,
      secretAccessKey: response.secretAccessKey,
      sessionToken: response.sessionToken,
      bucketName: response.bucketName,
      region: response.region,
      // An API before the member accepts raw bundles alone.
      bundleEncodings: Array.isArray(response.bundleEncodings) ? response.bundleEncodings : ['raw'],
    };
  }
}
