import { S3Client } from '@aws-sdk/client-s3';
import { S3ClientFactory } from '@/sdk/domain/ports/out/s3-client-factory';
import { UiUploadCredentials } from '@/sdk/domain/entities';

export interface S3UploadLimits {
  /** How long a connection may take to be made. */
  readonly connectionTimeoutMs: number;
  /** How long a connection may be silent in both directions. */
  readonly silenceTimeoutMs: number;
}

/**
 * The second limit is on silence, not on the whole request, so a big file on a
 * slow line is never cut while its bytes move. It is long, because the last
 * megabytes wait in the system's own buffer, where nobody sees them leave.
 */
const UPLOAD_LIMITS: S3UploadLimits = { connectionTimeoutMs: 10_000, silenceTimeoutMs: 120_000 };

/**
 * AWS implementation of S3ClientFactory that creates real S3Client instances
 */
export class AwsS3ClientFactory implements S3ClientFactory {
  constructor(private readonly limits: S3UploadLimits = UPLOAD_LIMITS) {}

  /**
   * Create an AWS S3Client configured with the provided credentials
   */
  createS3Client(credentials: UiUploadCredentials): S3Client {
    return new S3Client({
      region: credentials.region,
      credentials: {
        accessKeyId: credentials.accessKey,
        secretAccessKey: credentials.secretKey,
        sessionToken: credentials.sessionToken
      },
      requestHandler: {
        connectionTimeout: this.limits.connectionTimeoutMs,
        socketTimeout: this.limits.silenceTimeoutMs,
      }
    });
  }
}
