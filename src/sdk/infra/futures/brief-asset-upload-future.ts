import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { BriefRepository } from '@/sdk/domain/ports/out/brief-repository';

/**
 * The synchronized capability bound the API domain enforces at the
 * `assetAdd` confirm (`MAX_BRIEF_ASSET_BYTES` in `packages/api/src/domain/entities/Brief.ts`
 * and the harness tool's own copy) — keep the three in sync. The future
 * mirrors the check locally so an oversize file never leaves the machine.
 */
export const SDK_MAX_BRIEF_ASSET_BYTES = 512 * 1024 * 1024;

/**
 * The result of uploading a local file as a brief asset: the asset's
 * identity drawn from the materialised brief the confirm returned — the
 * stored `name`, the content type the staged object carried, the zero-padded
 * `version`, the S3 `key` the durable bytes were written to (derived by the
 * platform's `briefs/{briefId}/assets/{name}/{version}` convention), the byte
 * `size`, and `agentUpload` as the provenance `source`.
 */
export interface BriefAssetUploadResult {
  name: string;
  contentType: string;
  version: string;
  s3Key: string;
  sizeBytes: number;
  source: 'agentUpload';
}

/**
 * Lazy future that attaches a local file to a brief as a first-class brief
 * asset through the presigned direct-to-S3 transport, mirroring
 * {@link BriefAssetDownloadFuture} in the opposite direction: download reads
 * bytes to a path, upload reads bytes from a path. The three-step transport
 * (presign, raw-byte `PUT`, confirming `assetAdd`) is performed internally
 * and exposes no intermediate state: the file's bytes stream from disk to the
 * presigned URL — no Lambda envelope, gateway bandwidth, or function duration
 * ever bounds the upload — and the future resolves only after the confirm's
 * materialised brief carries the asset. Not supported in browser contexts
 * (the filesystem read fails with the established error before any network
 * traffic).
 */
export class BriefAssetUploadFuture extends Future<BriefAssetUploadResult, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      briefRepo: BriefRepository;
      briefId: string;
      params: { name: string; path: string; contentType: string };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<BriefAssetUploadResult, string>> {
    try {
      let fsPromises;
      let fsModule;
      let streamModule;
      try {
        fsPromises = await import('fs/promises');
        fsModule = await import('fs');
        streamModule = await import('stream');
      } catch {
        return err('Brief asset upload is not supported in browser contexts. Use the Node admin client.');
      }

      const stats = await fsPromises.stat(this.input.params.path);
      if (!stats.isFile()) {
        return err(`Brief asset upload path is not a file: ${this.input.params.path}`);
      }
      if (stats.size > SDK_MAX_BRIEF_ASSET_BYTES) {
        return err(
          `Brief asset exceeds the capability bound: the file is ${stats.size} bytes, at most ${SDK_MAX_BRIEF_ASSET_BYTES} bytes (512 MiB) are allowed.`
        );
      }

      // Step 1: request the one-time presigned PUT target scoped to
      // brief-asset-uploads/{tenantId}/{briefId}/{refKey}. The size is signed
      // into it, and counts for what the account can upload in one day.
      const target = await this.input.briefRepo.requestAssetUpload({
        briefId: this.input.briefId,
        contentType: this.input.params.contentType,
        sizeBytes: stats.size,
      });

      // Step 2: PUT the file's raw bytes to the presigned URL, streaming from
      // disk rather than buffering the file whole. The content-type header
      // travels — the presigned URL is self-authorizing, and the type is the
      // one the presign signed in (so it becomes the stored object's
      // metadata and the confirm draws the content type from it). The
      // `Content-Length` header is load-bearing: a streaming fetch body with
      // no length is sent with `Transfer-Encoding: chunked`, and S3's
      // `PutObject` does not implement raw HTTP chunked framing — it answers
      // `501 Not Implemented` ("A header you provided implies functionality
      // that is not implemented"), the beta 2026-10-08 failure of every
      // `brief_upload_asset` call. The size is already known from the stat
      // above, and undici honors an explicit content-length with a stream
      // body (no chunked framing), so the upload stays streamed.
      const body = streamModule.Readable.toWeb(
        fsModule.createReadStream(this.input.params.path),
      ) as unknown as ReadableStream<Uint8Array>;
      // `duplex: 'half'` is required by the runtime (undici) for a streaming
      // request body; the installed @types/node RequestInit does not carry
      // the field yet, hence the widened literal type here.
      const putInit: RequestInit & { duplex?: 'half' } = {
        method: 'PUT',
        headers: {
          'Content-Type': this.input.params.contentType,
          'Content-Length': String(stats.size),
        },
        body,
        duplex: 'half',
      };
      const putResponse = await fetch(target.uploadUrl, putInit);
      if (!putResponse.ok) {
        return err(`Brief asset upload PUT failed: ${putResponse.status} ${putResponse.statusText}`);
      }

      // Step 3: confirm through the existing appendEvent path with the upload
      // source, then draw the asset's identity from the materialised brief.
      const brief = await this.input.briefRepo.appendEvent({
        briefId: this.input.briefId,
        type: 'assetAdd',
        author: { name: 'user' },
        payload: { name: this.input.params.name, uploadRefKey: target.refKey },
      });
      const asset = brief.assets.find(a => a.name === this.input.params.name);
      if (asset === undefined) {
        return err(`Brief asset upload succeeded but asset '${this.input.params.name}' was not found on the brief.`);
      }
      return ok({
        name: asset.name,
        contentType: asset.contentType,
        version: asset.latestVersion,
        s3Key: `briefs/${brief.id}/assets/${asset.name}/${asset.latestVersion}`,
        sizeBytes: asset.sizeBytes,
        source: 'agentUpload',
      });
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
