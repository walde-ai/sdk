import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { BriefRepository } from '@/sdk/domain/ports/out/brief-repository';

/**
 * Lazy future resolving to a mockup version's HTML document.
 *
 * Returned by {@link BriefFuture.mockup} so callers can chain fluently:
 *   const html = await waldeAdmin.brief({ id: briefId }).mockup({ name: 'home' }).resolve();
 */
export class MockupHtmlFuture extends Future<string, WaldeAdmin> {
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

  async resolve(): Promise<Result<string, string>> {
    try {
      const html = await this.briefRepo.getMockupHtml(this.briefId, this.name, this.version);
      return ok(html);
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
