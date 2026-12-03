import { Content } from '@/sdk/domain/entities';
import { ContentRepo } from '@/sdk/domain/ports/out/content-repo';

/**
 * Lists contents for a site
 */
export class ListContents {
  constructor(private readonly contentRepo: ContentRepo) {}

  /**
   * Lists the contents of a site, the soft-deleted ones excluded: the
   * listing is what the site shows, and a deleted post has left it.
   * @param siteId - The site identifier
   * @returns Array of contents
   */
  async execute(siteId: string): Promise<Content[]> {
    return await this.contentRepo.list(siteId);
  }

  /**
   * Resolves the content id an existing key addresses, or null when no
   * listed content of the site carries that key. The key-resolution half
   * of the inline publish's supersede rule: the setter lists, matches the
   * key, and passes the existing id to the unified publish so a repeated
   * key publishes a superseding version rather than a duplicate. A key
   * whose only post was soft-deleted resolves to null — the listing no
   * longer carries that post — so publishing the key creates a new post
   * instead of superseding the deleted one, which would keep it deleted
   * and remove the rendered file the publish just wrote.
   */
  async findByKey(siteId: string, key: string): Promise<Content | null> {
    const contents = await this.contentRepo.list(siteId);
    return contents.find((content) => content.key === key) ?? null;
  }
}
