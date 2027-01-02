import { Brief, BriefEvent, BriefEnvelope, BriefEventType } from '@/sdk/domain/entities/brief';

export interface AppendBriefEventParams {
  briefId?: string;
  projectId?: string;
  type: BriefEventType;
  /**
   * The author the client declares. Optional: the server stamps user
   * callers itself (a client must not be able to spoof another person's
   * name) and requires it only for scope-token callers (the agents, which
   * self-identify).
   */
  author?: { name: string };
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

  /**
   * Request a one-time presigned upload target staging a local file's bytes
   * under `brief-asset-uploads/{tenantId}/{briefId}/{refKey}` in the
   * environment-wide storage bucket. The returned `uploadUrl` is a raw-byte
   * `PUT` target with the declared content type signed in (stored as the
   * object's metadata); the confirming `assetAdd` carries the returned
   * `refKey` as its `uploadRefKey`.
   */
  requestAssetUpload(request: BriefAssetUploadRequest): Promise<BriefAssetUploadTarget>;
}

export interface BriefAssetUploadRequest {
  readonly briefId: string;
  readonly contentType: string;
  readonly sizeBytes: number;
}

export interface BriefAssetUploadTarget {
  refKey: string;
  uploadUrl: string;
}

export interface BriefAssetBytesResult {
  contentType: string;
  encoding: 'utf-8' | 'base64';
  content: string;
}
