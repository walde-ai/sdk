import { describe, it, expect, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { BriefAssetUploadRequest, BriefRepository } from '@/sdk/domain/ports/out/brief-repository';
import { Brief } from '@/sdk/domain/entities/brief';
import { BriefAssetUploadFuture } from '@/sdk/infra/futures/brief-asset-upload-future';
import type { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

/**
 * The transport-fidelity suite for the presigned brief-asset upload: the
 * future's raw-byte `PUT` must carry the file's size as `Content-Length`,
 * because a streaming fetch body with no length is framed with
 * `Transfer-Encoding: chunked` and S3's `PutObject` does not implement raw
 * HTTP chunked framing — it answers `501 Not Implemented`, the beta
 * 2026-10-08 failure of every `brief_upload_asset` call. The presign target
 * is a real loopback HTTP server so the suite observes the exact wire
 * request undici produces, not a stubbed fetch.
 */
interface CapturedPut {
  method: string | undefined;
  contentType: string | undefined;
  contentLength: string | undefined;
  transferEncoding: string | undefined;
  byteCount: number;
}

function startPutSink(responseStatus: number): Promise<{ server: http.Server; url: () => string; captured: () => CapturedPut }> {
  let capturedPut: CapturedPut = {
    method: undefined,
    contentType: undefined,
    contentLength: undefined,
    transferEncoding: undefined,
    byteCount: 0,
  };

  const server = http.createServer((req, res) => {
    let byteCount = 0;
    req.on('data', (chunk: Buffer) => {
      byteCount += chunk.length;
    });
    req.on('end', () => {
      capturedPut = {
        method: req.method,
        contentType: req.headers['content-type'],
        contentLength: req.headers['content-length'],
        transferEncoding: req.headers['transfer-encoding'],
        byteCount,
      };
      if (responseStatus === 200) {
        res.writeHead(200);
        res.end();
      } else {
        res.writeHead(responseStatus, 'Not Implemented');
        res.end();
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        server,
        url: () => `http://127.0.0.1:${port}/brief-asset-uploads/t-tenant/b-brief/r-ref`,
        captured: () => capturedPut,
      });
    });
  });
}

function makeBriefRepo(uploadUrl: string): BriefRepository & { appendCalls: Array<Record<string, unknown>>; requests: BriefAssetUploadRequest[] } {
  const requests: BriefAssetUploadRequest[] = [];
  const appendCalls: Array<Record<string, unknown>> = [];
  const materialized = new Brief(
    'b-brief', 'p-1', 't-tenant', 'A brief', 'DRAFT', '2026-10-08T00:00:00Z',
    {}, [], [],
    [{ name: 'hero.jpg', latestVersion: 'v01', versionCount: 1, contentType: 'image/png', sizeBytes: 0, source: 'agentUpload' }],
    {},
  );
  return {
    appendEvent: async (params) => {
      appendCalls.push(params as unknown as Record<string, unknown>);
      return materialized;
    },
    getById: async () => {
      throw new Error('not expected in this suite');
    },
    getEvents: async () => {
      throw new Error('not expected in this suite');
    },
    list: async () => [],
    getMockupHtml: async () => {
      throw new Error('not expected in this suite');
    },
    getAssetBytes: async () => {
      throw new Error('not expected in this suite');
    },
    requestAssetUpload: async (request) => {
      requests.push(request);
      return { refKey: 'r-ref', uploadUrl };
    },
    appendCalls,
    requests,
  };
}

describe('BriefAssetUploadFuture', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-brief-upload-'));
  const uploadPath = path.join(tempDir, 'hero.jpg');

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('PUTs the file with its size as Content-Length and no chunked framing', async () => {
    const payload = Buffer.alloc(12_345, 7);
    fs.writeFileSync(uploadPath, payload);
    const sink = await startPutSink(200);
    const briefRepo = makeBriefRepo(sink.url());

    try {
      const result = await new BriefAssetUploadFuture({
        parent: {} as WaldeAdmin,
        briefRepo,
        briefId: 'b-brief',
        params: { name: 'hero.jpg', path: uploadPath, contentType: 'image/png' },
      }).resolve();

      expect(result.isOk()).toBe(true);
      expect(briefRepo.requests).toEqual([{ briefId: 'b-brief', contentType: 'image/png', sizeBytes: 12_345 }]);

      const captured = sink.captured();
      expect(captured.method).toBe('PUT');
      expect(captured.contentType).toBe('image/png');
      expect(captured.contentLength).toBe('12345');
      expect(captured.transferEncoding).toBeUndefined();
      expect(captured.byteCount).toBe(12_345);

      expect(briefRepo.appendCalls).toEqual([
        {
          briefId: 'b-brief',
          type: 'assetAdd',
          author: { name: 'user' },
          payload: { name: 'hero.jpg', uploadRefKey: 'r-ref' },
        },
      ]);
    } finally {
      await new Promise<void>((resolve) => sink.server.close(() => resolve()));
    }
  });

  it('surfaces a rejected PUT with its status, as the beta 501 did', async () => {
    fs.writeFileSync(uploadPath, Buffer.from('a-few-bytes', 'utf-8'));
    const sink = await startPutSink(501);
    const briefRepo = makeBriefRepo(sink.url());

    try {
      const result = await new BriefAssetUploadFuture({
        parent: {} as WaldeAdmin,
        briefRepo,
        briefId: 'b-brief',
        params: { name: 'hero.jpg', path: uploadPath, contentType: 'image/png' },
      }).resolve();

      expect(result.isErr()).toBe(true);
      if (result.isErr()) {
        expect(result.error).toBe('Brief asset upload PUT failed: 501 Not Implemented');
      }
      // The confirm never fires for a failed transport.
      expect(briefRepo.appendCalls).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => sink.server.close(() => resolve()));
    }
  });
});
