import { describe, it, expect } from 'vitest';
import { PutObjectCommand } from '@aws-sdk/client-s3';

import { AwsS3AssetFilesRepo } from '../aws-s3-asset-files-repo';
import { File } from '@/sdk/domain/entities';

/**
 * The transport-shape pin in the spirit of the #1346 regression: the asset
 * upload must reach the credential-scoped target (the credentials' bucket,
 * under the `_walde/assets/` prefix) with the content type derived from the
 * file's extension — never an asserted or guessed type.
 */
function recordingFactory() {
  const sent: PutObjectCommand[] = [];
  return {
    sent,
    factory: {
      createS3Client: () => ({
        send: async (command: PutObjectCommand) => {
          sent.push(command);
        },
      }),
    },
  };
}

function credentials() {
  return {
    accessKey: 'a',
    secretKey: 's',
    sessionToken: 't',
    region: 'eu-central-1',
    bucketName: 'bucket-name',
  } as never;
}

describe('AwsS3AssetFilesRepo transport shape (#1346 spirit)', () => {
  it('PUTs to the credential-scoped bucket under _walde/assets/ with the extension-derived content type', async () => {
    const { sent, factory } = recordingFactory();
    const repo = new AwsS3AssetFilesRepo(factory as never);

    await repo.uploadFile(new File('images/hero-1.jpg', Buffer.from('jpeg-bytes')), credentials());

    expect(sent.length).toBe(1);
    const command = sent[0];
    expect(command.input.Bucket).toBe('bucket-name');
    expect(command.input.Key).toBe('_walde/assets/images/hero-1.jpg');
    expect(command.input.ContentType).toBe('image/jpeg');
  });

  it.each([
    ['manifest.webmanifest', 'application/manifest+json'],
    ['fonts/inter.woff2', 'font/woff2'],
    ['fonts/inter.otf', 'font/otf'],
    ['images/hero.avif', 'image/avif'],
    ['docs/brochure.PDF', 'application/pdf'],
  ])('uploads %s as %s, from the table the UI upload shares (#1961)', async (filePath, contentType) => {
    const { sent, factory } = recordingFactory();
    const repo = new AwsS3AssetFilesRepo(factory as never);

    await repo.uploadFile(new File(filePath, Buffer.from('x')), credentials());

    expect(sent[0].input.ContentType).toBe(contentType);
  });

  it('falls back to application/octet-stream for an unknown extension', async () => {
    const { sent, factory } = recordingFactory();
    const repo = new AwsS3AssetFilesRepo(factory as never);

    await repo.uploadFile(new File('data.bin', Buffer.from('x')), credentials());

    expect(sent[0].input.ContentType).toBe('application/octet-stream');
  });
});
