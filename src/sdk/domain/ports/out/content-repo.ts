import { Content, ContentVersion } from '@/sdk/domain/entities';

/**
 * The unified publish contract. `contentId` omitted or undefined means
 * "create a new post"; `formatId` is `native:post:v01` for native posts and
 * a custom format id otherwise; `fields` is a plain map from field name to
 * value — a string (every scalar type, a `select` option, a `reference`
 * content id), a number, or an array of content ids (a `referenceList`). For
 * the native format the adapter synthesizes the `metadata` part and reads
 * the `body` part from the map's `body` entry; for custom formats each entry
 * becomes one part typed by the format definition, with no validation of the
 * values: the server's `400` is the verdict.
 */
export interface PublishContentParams {
  contentId?: string;
  siteId: string;
  name: string;
  key: string;
  locale: string;
  formatId: string;
  fields: Record<string, string | number | string[]>;
  /**
   * The flat primitive metadata map the native branch carries into the
   * `metadata` part. Backfilled to an empty map for existing callers that
   * do not pass one.
   */
  metadata?: Record<string, string | number | boolean>;
}

export interface ContentRepo {
  /**
   * Lists the posts of a site the way the API's listing answers them: a
   * soft-deleted post is not among them, so between its `delete` and its
   * `restore` it is reachable only through `get`.
   */
  list(siteId: string): Promise<Content[]>;
  get(contentId: string, locale: string): Promise<{
    id: string;
    siteId: string;
    name: string;
    key: string;
    state: string;
    locale: string;
    availableLocales: string[];
    latestVersion: object | null;
    formatId: string;
  }>;
  pushContent(content: Content, contentVersion: ContentVersion): Promise<Content>;
  publishContent(params: PublishContentParams): Promise<{ id: string }>;
  /**
   * Soft-deletes a post of the site: the record is kept in the `DELETED`
   * state with its versions, but the post leaves the site and every listing.
   * Repeating the call on an already deleted post is a no-op.
   */
  delete(siteId: string, params: DeleteContentParams): Promise<void>;
  /**
   * Restores a soft-deleted post of the site, the inverse of `delete`: the
   * record goes back to the `PUBLISHED` state and the latest version of
   * every locale is rendered again, so the post returns to the site and
   * every listing. The call is idempotent: repeating it on a published
   * post re-renders every locale.
   */
  restore(siteId: string, params: DeleteContentParams): Promise<RestoreContentResult>;
}

export interface DeleteContentParams {
  contentId: string;
}

/**
 * The content identity a restore answers with: the post's id, site, name,
 * key, and format, with the state the restore put it back to.
 */
export interface RestoreContentResult {
  id: string;
  siteId: string;
  name: string;
  key: string;
  state: string;
  formatId: string;
}
