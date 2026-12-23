import { PutObjectCommand } from '@aws-sdk/client-s3';

import { RemoteFilesRepo } from '@/sdk/domain/ports/out/remote-files-repo';
import { S3ClientFactory } from '@/sdk/domain/ports/out/s3-client-factory';
import { File, UiUploadCredentials } from '@/sdk/domain/entities';
import { WaldeLocalError } from '@/sdk/domain/errors';
import { contentTypeOfUploadedFile } from '@/sdk/infra/adapters/uploaded-file-content-type';

export class AwsS3AssetFilesRepo implements RemoteFilesRepo {
  constructor(private readonly s3ClientFactory: S3ClientFactory) {}

  public async uploadFiles(files: File[], credentials: UiUploadCredentials): Promise<void> {
    for (const file of files) {
      await this.uploadFile(file, credentials);
    }
  }

  public async uploadFile(file: File, credentials: UiUploadCredentials): Promise<void> {
    const s3Client = this.s3ClientFactory.createS3Client(credentials);

    const command = new PutObjectCommand({
      Bucket: credentials.bucketName,
      Key: `_walde/assets/${file.path}`,
      Body: file.content,
      ContentType: contentTypeOfUploadedFile(file.path)
    });

    try {
      await s3Client.send(command);
    } catch (error) {
      throw new WaldeLocalError('Failed to upload asset to S3', error as Error, { filePath: file.path });
    }
  }
}
