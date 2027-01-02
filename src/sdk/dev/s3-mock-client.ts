import { S3Client } from '@aws-sdk/client-s3';

import type { UiUploadCredentials } from '@/sdk/domain/entities';

/**
 * The S3 client of AWS, pointed at the S3 endpoint of a local server.
 *
 * It is the client of the product and no imitation, so a condition, a header
 * or an error means the same locally as on AWS.
 */
export class S3MockClient extends S3Client {
  constructor(endpoint: string, credentials: UiUploadCredentials) {
    super({
      endpoint,
      forcePathStyle: true,
      region: credentials.region,
      credentials: {
        accessKeyId: credentials.accessKey,
        secretAccessKey: credentials.secretKey,
        sessionToken: credentials.sessionToken,
      },
    });
  }
}
