import { Content, ContentVersion, ContentState, Format, ContentPart, FormatPart, KeyValuePart, MarkdownPart } from '@/sdk/domain/entities';
import { WaldeValidationError } from '@/sdk/domain/errors';
/** The single format ID the Walde CMS API accepts. */
const SUPPORTED_FORMAT_ID = 'native:post:v01';

/**
 * The site and locale a parsed file version belongs to.
 */
export interface ParseContentFileParams {
  siteId: string;
  locale: string;
}

/**
 * Interactor for parsing markdown files into Content and ContentVersion entities
 */
export class ParseContentFile {
  /**
   * Parses file content into domain entities
   * @param frontmatter - YAML frontmatter object
   * @param body - Markdown body content
   * @param params - The site the content belongs to and the locale of the version
   * @returns Object containing Content and ContentVersion entities
   */
  public execute(
    frontmatter: Record<string, any>,
    body: string,
    params: ParseContentFileParams
  ): { content: Content; contentVersion: ContentVersion } {
    // Extract content properties from frontmatter
    const contentId = frontmatter.id;
    
    if (!frontmatter.name) {
      throw new WaldeValidationError('Content name is required in frontmatter', { field: 'name' });
    }
    if (!frontmatter.key) {
      throw new WaldeValidationError('Content key is required in frontmatter', { field: 'key' });
    }
    if (!frontmatter.format) {
      throw new WaldeValidationError('Content format is required in frontmatter', { field: 'format' });
    }

    const formatId: string = frontmatter.format;
    if (formatId !== SUPPORTED_FORMAT_ID) {
      throw new WaldeValidationError(
        `Unsupported content format '${formatId}'. The only accepted value is '${SUPPORTED_FORMAT_ID}'.`,
        { field: 'format', value: formatId }
      );
    }

    const name = frontmatter.name;
    const key = frontmatter.key;
    const state = frontmatter.state === 'DELETED' ? ContentState.DELETED : ContentState.PUBLISHED;

    // Create Content entity
    const content = new Content(contentId, params.siteId, name, key, state, formatId);

    // Create Format with metadata and body parts
    const formatParts = new Map<string, FormatPart>();
    formatParts.set('metadata', new KeyValuePart());
    formatParts.set('body', new MarkdownPart());

    const format = new Format(formatId, formatId, formatParts);

    // Create ContentParts
    const parts = new Map<string, ContentPart<any>>();

    // Use explicit metadata field if present, otherwise extract non-system fields
    let metadataData: any;
    if (frontmatter.metadata) {
      metadataData = frontmatter.metadata;
    } else {
      // Extract all frontmatter except system fields
      metadataData = { ...frontmatter };
      delete metadataData.id;
      delete metadataData.name;
      delete metadataData.key;
      delete metadataData.state;
      delete metadataData.format;
    }

    parts.set('metadata', new ContentPart(new KeyValuePart(), metadataData));
    parts.set('body', new ContentPart(new MarkdownPart(), body));

    // Create ContentVersion
    const contentVersion = new ContentVersion(
      undefined, // version ID will be assigned by backend
      contentId || '', // contentId can be empty for new content creation
      name,
      key,
      format,
      parts,
      params.locale
    );

    return { content, contentVersion };
  }
}
