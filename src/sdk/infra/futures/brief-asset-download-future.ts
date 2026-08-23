import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { BriefRepository } from '@/sdk/domain/ports/out/brief-repository';

/**
 * The result of downloading a brief asset into the local filesystem: the
 * absolute path the bytes were written to and the asset's content type.
 */
export interface BriefAssetDownloadResult {
  destPath: string;
  contentType: string;
}

/**
 * Lazy future that fetches a brief asset version's bytes and writes them to a
 * local filesystem path. Mirrors {@link KnowledgeBaseAssetDownloadFuture}:
 * the bytes are the raw original, written verbatim to `destPath`. Not
 * supported in browser contexts.
 */
export class BriefAssetDownloadFuture extends Future<BriefAssetDownloadResult, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      briefRepo: BriefRepository;
      briefId: string;
      params: { name: string; destPath: string; version?: string };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<BriefAssetDownloadResult, string>> {
    try {
      const bytes = await this.input.briefRepo.getAssetBytes(
        this.input.briefId,
        this.input.params.name,
        this.input.params.version,
      );

      const body = bytes.encoding === 'utf-8'
        ? Buffer.from(bytes.content, 'utf-8')
        : Buffer.from(bytes.content, 'base64');

      let fsPromises;
      try {
        fsPromises = await import('fs/promises');
      } catch {
        return err('Brief asset download is not supported in browser contexts. Use the Node admin client.');
      }

      await fsPromises.writeFile(this.input.params.destPath, body);
      return ok({ destPath: this.input.params.destPath, contentType: bytes.contentType });
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
