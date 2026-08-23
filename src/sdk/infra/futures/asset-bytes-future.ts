import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import {
  BriefRepository,
  BriefAssetBytesResult,
} from '@/sdk/domain/ports/out/brief-repository';

/**
 * Lazy future resolving to a brief asset version's raw bytes in the standard
 * encoded shape (`contentType`, `encoding`, `content`).
 *
 * Returned by {@link BriefFuture.asset} so callers can chain fluently:
 *   const bytes = await waldeAdmin.brief({ id }).asset({ name: 'logo' }).resolve();
 */
export class AssetBytesFuture extends Future<BriefAssetBytesResult, WaldeAdmin> {
  private readonly briefId: string;
  private readonly name: string;
  private readonly version?: string;
  private readonly briefRepo: BriefRepository;

  constructor({
    parent,
    briefRepo,
    briefId,
    name,
    version,
  }: {
    parent: WaldeAdmin;
    briefRepo: BriefRepository;
    briefId: string;
    name: string;
    version?: string;
  }) {
    super({ parent });
    this.briefRepo = briefRepo;
    this.briefId = briefId;
    this.name = name;
    this.version = version;
  }

  async resolve(): Promise<Result<BriefAssetBytesResult, string>> {
    try {
      const bytes = await this.briefRepo.getAssetBytes(this.briefId, this.name, this.version);
      return ok(bytes);
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
