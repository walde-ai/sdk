import { describe, it, expect } from 'vitest';
import { PutObjectCommand } from '@aws-sdk/client-s3';

import { AwsS3FilesRepo } from '../aws-s3-files-repo';
import { File } from '@/sdk/domain/entities';

/**
 * The transport shape of a UI upload: each file reaches the root of the
 * credentials' bucket under its own path, with the content type S3 stores and
 * CloudFront then serves to the visitor (#1961).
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

async function uploadedContentType(filePath: string): Promise<string | undefined> {
  const { sent, factory } = recordingFactory();
  await new AwsS3FilesRepo(factory as never).uploadFile(new File(filePath, Buffer.from('bytes')), credentials());
  return sent[0].input.ContentType;
}

describe('AwsS3FilesRepo transport shape', () => {
  it('PUTs each file to the credential-scoped bucket under its own path', async () => {
    const { sent, factory } = recordingFactory();

    await new AwsS3FilesRepo(factory as never).uploadFiles(
      [new File('index.html', Buffer.from('<html></html>')), new File('assets/app.js', Buffer.from('run();'))],
      credentials(),
    );

    expect(sent.map((command) => [command.input.Bucket, command.input.Key, command.input.ContentType])).toEqual([
      ['bucket-name', 'index.html', 'text/html'],
      ['bucket-name', 'assets/app.js', 'application/javascript'],
    ]);
  });

  it.each([
    ['index.html', 'text/html'],
    ['assets/index-B1x9.css', 'text/css'],
    ['sw.js', 'application/javascript'],
    ['assets/chunk.mjs', 'application/javascript'],
    ['data.json', 'application/json'],
    ['manifest.webmanifest', 'application/manifest+json'],
    ['assets/codec.wasm', 'application/wasm'],
    ['logo.png', 'image/png'],
    ['photo.jpg', 'image/jpeg'],
    ['photo.jpeg', 'image/jpeg'],
    ['spinner.gif', 'image/gif'],
    ['icon.svg', 'image/svg+xml'],
    ['favicon.ico', 'image/x-icon'],
    ['hero.webp', 'image/webp'],
    ['hero.avif', 'image/avif'],
    ['fonts/inter.woff', 'font/woff'],
    ['fonts/inter.woff2', 'font/woff2'],
    ['fonts/inter.ttf', 'font/ttf'],
    ['fonts/inter.otf', 'font/otf'],
    ['brochure.pdf', 'application/pdf'],
    ['robots.txt', 'text/plain'],
    ['sitemap.xml', 'application/xml'],
  ])('uploads %s as %s', async (filePath, contentType) => {
    expect(await uploadedContentType(filePath)).toBe(contentType);
  });

  it('reads the extension after the last dot, case ignored', async () => {
    expect(await uploadedContentType('v1.2/Site.Min.WEBMANIFEST')).toBe('application/manifest+json');
  });

  it.each(['data.bin', 'LICENSE', 'v1.2/LICENSE', 'notes.constructor'])(
    'falls back to application/octet-stream for %s, whose extension it does not know',
    async (filePath) => {
      expect(await uploadedContentType(filePath)).toBe('application/octet-stream');
    },
  );
});
