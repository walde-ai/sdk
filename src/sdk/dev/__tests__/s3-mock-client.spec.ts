import { createServer } from 'http';
import type { IncomingHttpHeaders, Server } from 'http';
import type { AddressInfo } from 'net';

import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { S3MockClientFactory } from '@/sdk/dev/s3-mock-client-factory';
import { UiUploadCredentials } from '@/sdk/domain/entities';

/**
 * The local integration tests upload through this client. It leaves nothing of
 * a request out: a condition that it dropped would turn every first deploy
 * into a push that replaces what is there.
 */
describe('S3MockClient', () => {
  let server: Server;
  let requests: { method: string; path: string; headers: IncomingHttpHeaders; body: string }[];
  let answer: { status: number; headers?: Record<string, string>; body?: string };

  beforeEach(async () => {
    requests = [];
    answer = { status: 200, headers: { ETag: '"1"' } };
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        requests.push({ method: request.method!, path: request.url!.split('?')[0], headers: request.headers, body: Buffer.concat(chunks).toString('utf8') });
        response.writeHead(answer.status, answer.headers).end(answer.body);
      });
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
  });

  const client = () => new S3MockClientFactory(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    .createS3Client(new UiUploadCredentials('AKIALOCAL', 'secret', 'the-session', new Date(Date.now() + 60_000), 'eu-central-1', 'site-ui'));

  it('sends the object with its type, its metadata and the session of the credentials', async () => {
    const { ETag } = await client().send(new PutObjectCommand({ Bucket: 'site-ui', Key: 'a folder/page.html', Body: 'the page', ContentType: 'text/html', Metadata: { 'walde-origin': 'starter' } }));

    expect(ETag).toBe('"1"');
    expect(requests).toEqual([expect.objectContaining({ method: 'PUT', path: '/site-ui/a%20folder/page.html', body: 'the page' })]);
    expect(requests[0].headers).toMatchObject({ 'content-type': 'text/html', 'x-amz-meta-walde-origin': 'starter', 'x-amz-security-token': 'the-session' });
  });

  it.each([
    ['If-None-Match', { IfNoneMatch: '*' }, { 'if-none-match': '*' }],
    ['If-Match', { IfMatch: '"0"' }, { 'if-match': '"0"' }],
  ])('sends the condition %s and answers what S3 says to it', async (_name, condition, header) => {
    answer = { status: 412, headers: { 'Content-Type': 'application/xml' }, body: '<Error><Code>PreconditionFailed</Code><Message>no</Message></Error>' };

    await expect(client().send(new PutObjectCommand({ Bucket: 'site-ui', Key: 'index.html', Body: 'the page', ...condition })))
      .rejects.toMatchObject({ name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } });
    expect(requests).toHaveLength(1);
    expect(requests[0].headers).toMatchObject(header);
  });

  it('reads what S3 says about an object', async () => {
    answer = { status: 200, headers: { ETag: '"1"', 'x-amz-meta-walde-origin': 'starter' } };

    expect(await client().send(new HeadObjectCommand({ Bucket: 'site-ui', Key: 'index.html' }))).toMatchObject({ ETag: '"1"', Metadata: { 'walde-origin': 'starter' } });
    expect(requests).toEqual([expect.objectContaining({ method: 'HEAD', path: '/site-ui/index.html' })]);
  });
});
