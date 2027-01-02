import { createServer } from 'http';
import type { IncomingMessage, Server, ServerResponse } from 'http';
import type { AddressInfo } from 'net';

import { afterEach, describe, expect, it } from 'vitest';

import { UiUploadCredentials } from '@/sdk/domain/entities';
import { AwsS3ClientFactory } from '@/sdk/infra/adapters/aws-s3-client-factory';

const CREDENTIALS = new UiUploadCredentials('a', 's', 't', new Date(Date.now() + 900_000), 'eu-central-1', 'site-1-ui');
const TEST_TIMEOUT_MS = 30_000;
/**
 * The limit on silence is long against the time a busy machine keeps this
 * process waiting. A connection that takes too long fails with the same name as
 * a silent one, so its limit lies beyond the end of the test.
 */
const LIMITS = { connectionTimeoutMs: 2 * TEST_TIMEOUT_MS, silenceTimeoutMs: 2_000 };

/** The slow server reads at this rate for this time, clearly longer than the limit on silence. */
const SLOW_BYTES_PER_MS = 8_000;
const SLOW_MS = 4_500;
/**
 * Once the system holds the rest of a body in its own buffers, the client sees
 * no byte move, and that is silence, although the server reads. So the body is
 * larger than what the slow server reads (36 MB) and those buffers (at most
 * 38 MB on a current Linux) together.
 */
const BODY = Buffer.alloc(80_000_000);

let server: Server | undefined;

async function putAgainst(answer: (request: IncomingMessage, response: ServerResponse) => void): Promise<number> {
  const listening = createServer(answer);
  server = listening;
  await new Promise<void>((resolve) => { listening.listen(0, '127.0.0.1', resolve); });
  const client = new AwsS3ClientFactory(LIMITS).createS3Client(CREDENTIALS);
  // Through the client's own handler, so that the test can reach no other host.
  const { response } = await client.config.requestHandler.handle({
    protocol: 'http:', hostname: '127.0.0.1', port: (listening.address() as AddressInfo).port,
    method: 'PUT', path: '/big.bin', headers: { 'content-length': String(BODY.length) }, query: {}, body: BODY,
  } as never);
  return response.statusCode;
}

afterEach(async () => {
  if (server === undefined) {
    return;
  }
  server.closeAllConnections();
  await new Promise((resolve) => { server!.close(resolve); });
  server = undefined;
});

describe('AwsS3ClientFactory', { timeout: TEST_TIMEOUT_MS }, () => {
  it('gives a connection 10 seconds, and a silent one two minutes', async () => {
    const { requestHandler } = new AwsS3ClientFactory().createS3Client(CREDENTIALS).config;
    const options = await (requestHandler as unknown as { configProvider: Promise<object> }).configProvider;
    expect(options).toMatchObject({ connectionTimeout: 10_000, socketTimeout: 120_000 });
  });

  it('gives up on a storage that says nothing', async () => {
    await expect(putAgainst((request) => { request.resume(); })).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('lets a slow upload take longer than the limit on silence', async () => {
    const startedAt = performance.now();
    const status = await putAgainst((request, response) => {
      let received = 0;
      request.on('data', (slice: Buffer) => {
        received += slice.length;
        // Reads by the clock: a late turn catches up, and after the slow part the rest comes at once.
        const aheadMs = Math.min(received / SLOW_BYTES_PER_MS, SLOW_MS) - (performance.now() - startedAt);
        if (aheadMs > 0) {
          request.pause();
          setTimeout(() => request.resume(), aheadMs);
        }
      });
      request.on('end', () => { response.writeHead(200, { ETag: '"x"' }); response.end(); });
    });
    expect(status).toBe(200);
    expect(performance.now() - startedAt).toBeGreaterThan(LIMITS.silenceTimeoutMs * 2);
  });
});
