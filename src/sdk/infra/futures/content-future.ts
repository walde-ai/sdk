import { Future, ok, err } from '@/std';
import type { Result } from '@/std';
import { Content, ContentState } from '@/sdk/domain/entities';
import { type Locale } from '@/sdk/domain/entities/locale-catalogue';
import { ListContents } from '@/sdk/domain/interactors/content/list-contents';
import { PushContent } from '@/sdk/domain/interactors/content/push-content';
import { WaldeValidationError } from '@/sdk/domain/errors';

/**
 * The inline content-publish input of the `setContent` accessor: the stable
 * URL-safe key, the human-readable name, a map of flat primitive metadata
 * values, the markdown body (which may carry structured records as YAML
 * text), and the locale of the published version. Publishing a key that
 * already exists supersedes the previous content — the setter resolves the
 * existing content id by key and publishes a new version of it.
 */
export interface InlineContentParams {
  key: string;
  name: string;
  metadata: Record<string, string | number | boolean>;
  body: string;
  /** The locale of the published version; absent, the SDK default applies. */
  locale?: string;
}

/**
 * The custom-format publish input of the `setCustomContent` accessor: the
 * custom format the post is written against, the stable URL-safe key, the
 * human-readable name, the locale of the published version, and the typed
 * field values keyed by field name — a string for every scalar, `select`,
 * and `reference` field, a number for `number`, an array of content ids for
 * `referenceList`. An omitted field is backfilled from its default by the
 * server; every value is left to the server's `400`. Publishing a key that
 * already exists supersedes the previous content, the same rule as
 * `setContent`.
 */
export interface CustomContentParams {
  formatId: string;
  key: string;
  name: string;
  locale: Locale;
  fields: Record<string, string | number | string[]>;
}

export interface ContentParams {
  parent: any;
  siteId: string;
  contentId?: string;
  contentData?: Partial<Content>;
  filePath?: string;
  inline?: InlineContentParams;
  custom?: CustomContentParams;
  /**
   * The locale of a published file version; absent, the SDK's default
   * applies. The CLI resolves the site's primary language and passes it.
   */
  locale?: Locale;
}

/**
 * The locale a published version takes when the caller names none — the
 * platform's historical single locale, kept as the SDK-level default so
 * existing callers keep publishing exactly as before.
 */
export const DEFAULT_CONTENT_LOCALE = 'en-us';

/** The only format id the unified publish accepts for native posts. */
export const INLINE_CONTENT_FORMAT_ID = 'native:post:v01';

/**
 * Future for content operations
 */
export class ContentFuture extends Future<Content, ContentParams> {
  constructor(private params: ContentParams) {
    super({ parent: params });
  }

  /**
   * Set content properties
   */
  set(data: Partial<Content>): ContentFuture {
    return new ContentFuture({
      ...this.params,
      contentData: { ...this.params.contentData, ...data }
    });
  }

  /**
   * Resolve the content operation
   */
  async resolve(): Promise<Result<Content, Error>> {
    try {
      const config = this.params.parent.getConfig();

      if (this.params.filePath) {
        const { FileContentReader } = await import('@/sdk/infra/adapters/filesystem/file-content-reader');
        const { FileContentWriter } = await import('@/sdk/infra/adapters/filesystem/file-content-writer');
        const contentFileReader = new FileContentReader();
        const contentFileWriter = new FileContentWriter();
        const pushContent = new PushContent(
          config.contentRepo,
          contentFileReader,
          contentFileWriter
        );
        const result = await pushContent.execute(
          this.params.siteId,
          this.params.filePath,
          this.params.locale ?? DEFAULT_CONTENT_LOCALE,
        );
        return ok(result);
      } else if (this.params.inline) {
        return await this.resolveInline();
      } else if (this.params.custom) {
        return await this.resolveCustom();
      } else if (this.params.contentData) {
        if (!this.params.contentData.name) {
          return err(new WaldeValidationError('Content name is required'));
        }
        if (!this.params.contentData.key) {
          return err(new WaldeValidationError('Content key is required'));
        }
        if (!this.params.contentData.state) {
          return err(new WaldeValidationError('Content state is required'));
        }
        if (!this.params.contentData.formatId) {
          return err(new WaldeValidationError('Content format is required'));
        }

        const content = new Content(
          this.params.contentId,
          this.params.siteId,
          this.params.contentData.name,
          this.params.contentData.key,
          this.params.contentData.state,
          this.params.contentData.formatId
        );
        const result = await config.contentRepo.pushContent(content, {} as any);
        return ok(result);
      } else {
        throw new WaldeValidationError('No content data or file path provided');
      }
    } catch (error) {
      return err(error as Error);
    }
  }

  /**
   * The inline publish branch: list the site's contents, match the key, and
   * pass the existing id to the unified publish when found — so a repeated
   * key publishes a superseding version rather than a duplicate. The state
   * and format are fixed (published, `native:post:v01`); the locale is the
   * one the accessor resolved (the SDK default when the caller named none).
   */
  private async resolveInline(): Promise<Result<Content, Error>> {
    const inline = this.params.inline as InlineContentParams;
    const config = this.params.parent.getConfig();
    const listContents = new ListContents(config.contentRepo);
    const existing = await listContents.findByKey(this.params.siteId, inline.key);
    const { id } = await config.contentRepo.publishContent({
      ...(existing !== null ? { contentId: existing.id } : {}),
      siteId: this.params.siteId,
      name: inline.name,
      key: inline.key,
      locale: inline.locale ?? DEFAULT_CONTENT_LOCALE,
      formatId: INLINE_CONTENT_FORMAT_ID,
      fields: { body: inline.body },
      metadata: inline.metadata,
    });
    return ok(new Content(id, this.params.siteId, inline.name, inline.key, ContentState.PUBLISHED, INLINE_CONTENT_FORMAT_ID));
  }

  /**
   * The custom-format publish branch, mirroring the inline one: list the
   * site's contents, match the key, and pass the existing id to the unified
   * publish with the format id and the typed fields — so a repeated key
   * publishes a superseding version, and the key of a soft-deleted post
   * (absent from the listing) creates a new post. The state is fixed
   * (published); the locale is the one the accessor was given. The server's
   * rejection — an unknown field, a value outside the options, a bad
   * reference — propagates as the error carrying its message.
   */
  private async resolveCustom(): Promise<Result<Content, Error>> {
    const custom = this.params.custom as CustomContentParams;
    const config = this.params.parent.getConfig();
    const listContents = new ListContents(config.contentRepo);
    const existing = await listContents.findByKey(this.params.siteId, custom.key);
    const { id } = await config.contentRepo.publishContent({
      ...(existing !== null ? { contentId: existing.id } : {}),
      siteId: this.params.siteId,
      name: custom.name,
      key: custom.key,
      locale: custom.locale,
      formatId: custom.formatId,
      fields: custom.fields,
    });
    return ok(new Content(id, this.params.siteId, custom.name, custom.key, ContentState.PUBLISHED, custom.formatId));
  }
}
