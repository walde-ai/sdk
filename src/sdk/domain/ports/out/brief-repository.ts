import { Brief, BriefEvent, BriefEnvelope, BriefEventType } from '@/sdk/domain/entities/brief';

export interface AppendBriefEventParams {
  briefId?: string;
  projectId?: string;
  type: BriefEventType;
  author: { name: string };
  payload: Record<string, any>;
}

export interface BriefRepository {
  appendEvent(params: AppendBriefEventParams): Promise<Brief>;

  getById(id: string): Promise<Brief>;

  getEvents(id: string): Promise<BriefEvent[]>;

  list(projectId?: string): Promise<BriefEnvelope[]>;

  /**
   * Fetch the raw HTML for a mockup version. When `version` is omitted the
   * latest version is served.
   */
  getMockupHtml(briefId: string, name: string, version?: string): Promise<string>;

  /**
   * Fetch the raw bytes for a brief asset version. When `version` is omitted the
   * latest version is served. Returns the encoded content (utf-8 for text,
   * base64 otherwise) and the content type, mirroring the mockup and KB fetch
   * shapes.
   */
  getAssetBytes(briefId: string, name: string, version?: string): Promise<BriefAssetBytesResult>;
}

export interface BriefAssetBytesResult {
  contentType: string;
  encoding: 'utf-8' | 'base64';
  content: string;
}
