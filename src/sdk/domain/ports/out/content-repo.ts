import { Content, ContentVersion } from '@/sdk/domain/entities';

/**
 * The unified publish contract. `contentId` omitted or undefined means
 * "create a new post"; `formatId` is `native:post:v01` for native posts and
 * a custom format id otherwise; `fields` is a plain map from field name to
 * value. For the native format the adapter synthesizes the `metadata` part
 * and reads the `body` part from the map's `body` entry; for custom formats
 * each entry becomes one part typed by the format definition.
 */
export interface PublishContentParams {
  contentId?: string;
  siteId: string;
  name: string;
  key: string;
  locale: string;
  formatId: string;
  fields: Record<string, string | number>;
}

export interface ContentRepo {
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
}
