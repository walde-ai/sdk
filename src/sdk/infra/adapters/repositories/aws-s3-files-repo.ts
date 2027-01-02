import { createHash } from 'crypto';

import { PutObjectCommand } from '@aws-sdk/client-s3';
import type { PutObjectCommandInput } from '@aws-sdk/client-s3';
import { ConditionalRemoteFilesRepo, ConditionalUpload, ConditionalUploadAnswer } from '@/sdk/domain/ports/out/conditional-remote-files-repo';
import { S3ClientFactory } from '@/sdk/domain/ports/out/s3-client-factory';
import { File, UiUploadCredentials } from '@/sdk/domain/entities';
import { putObjectIf } from '@/sdk/infra/adapters/put-object-if';
import { s3UploadError } from '@/sdk/infra/adapters/s3-upload-remedy';
import { contentTypeOfUploadedFile } from '@/sdk/infra/adapters/uploaded-file-content-type';

/**
 * AWS S3 implementation for uploading UI files
 */
export class AwsS3FilesRepo implements ConditionalRemoteFilesRepo {
  constructor(private readonly s3ClientFactory: S3ClientFactory) {}

  /**
   * Upload files to AWS S3 using temporary credentials
   */
  public async uploadFiles(files: File[], credentials: UiUploadCredentials): Promise<void> {
    // Upload all files - errors will be thrown and handled by the interactor
    for (const file of files) {
      await this.uploadFile(file, credentials);
    }
  }

  /**
   * Upload a single file to AWS S3 using temporary credentials
   */
  public async uploadFile(file: File, credentials: UiUploadCredentials): Promise<void> {
    // Create S3 client using factory with runtime credentials
    const s3Client = this.s3ClientFactory.createS3Client(credentials);

    const command = new PutObjectCommand(this.objectOf(file, credentials));

    try {
      await s3Client.send(command);
    } catch (error) {
      throw s3UploadError('Failed to upload to S3', error, file.path);
    }
  }

  /**
   * Upload a file only when the bucket meets the condition, which S3 checks as part of the write.
   *
   * When the answer of the write was lost, the file is written once more over
   * its own bytes: that succeeds only if the bucket already holds them. The
   * UI bucket encrypts with S3's own keys, so an ETag is the MD5 of the bytes.
   */
  public async uploadFileIf({ file, credentials, condition }: ConditionalUpload): Promise<ConditionalUploadAnswer> {
    const s3Client = this.s3ClientFactory.createS3Client(credentials);
    try {
      const object = this.objectOf(file, credentials);
      const answer = await putObjectIf(s3Client, object, condition);
      if (answer.kind !== 'unclear') {
        return answer.kind;
      }
      const ownEtag = createHash('md5').update(file.content).digest('hex');
      const again = await putObjectIf(s3Client, object, { kind: 'etag', etag: ownEtag });
      return again.kind === 'unclear' ? 'refused' : again.kind;
    } catch (error) {
      throw s3UploadError('Failed to upload to S3', error, file.path);
    }
  }

  private objectOf(file: File, credentials: UiUploadCredentials): PutObjectCommandInput {
    return {
      Bucket: credentials.bucketName,
      Key: file.path,
      Body: file.content,
      ContentType: contentTypeOfUploadedFile(file.path)
    };
  }
}
