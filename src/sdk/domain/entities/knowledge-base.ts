/**
 * Catalog identity of the source object a Knowledge Base match came from.
 *
 * The S3 URI of the whole object is intentionally not repeated here; it appears
 * only as the match's `path`, the handle `fetch` consumes.
 */
export interface KnowledgeBaseObjectReference {
  objectId: string;
  version: string;
  name: string;
  contentType: string;
}

/**
 * A single Knowledge Base search match: the matched passage, its relevance
 * score, the catalog identity of its source object, and the S3 URI of the whole
 * source object an agent can fetch.
 */
export interface KnowledgeBaseMatch {
  passage: string;
  score: number;
  objectReference: KnowledgeBaseObjectReference;
  path: string;
}

/**
 * The whole bytes of a single object fetched from a project's data bucket.
 *
 * Text content types are returned `utf-8`-encoded; everything else is returned
 * `base64`, so a single contract serves both a brief read as text and an image
 * needed as bytes.
 */
export interface KnowledgeBaseFetchResult {
  contentType: string;
  encoding: 'utf-8' | 'base64';
  content: string;
}

export interface KnowledgeBaseFolder {
  path: string;
  about: string;
}

export interface KnowledgeBaseCustomLabel {
  name: string;
  about: string;
}

export interface KnowledgeBaseStructure {
  folders: KnowledgeBaseFolder[];
  customLabels: KnowledgeBaseCustomLabel[];
}

export interface KnowledgeBaseFolderItem {
  id: string;
  version: number;
  name: string;
  description: string;
}

export interface KnowledgeBaseCatalogRecord {
  project: string;
  id: string;
  version: number;
  current: boolean;
  kind: string;
  path: string;
  name: string;
  description: string;
  hash: string;
  contentType: string;
  embedded: boolean;
  labels: string[];
  assetSiteId: string;
}

export interface KnowledgeBaseThingVersion {
  id: string;
  version: number;
}

export interface KnowledgeBaseWriteInlineItem {
  type: 'inline';
  content: string;
}

export interface KnowledgeBaseWriteStagingKeyItem {
  type: 'stagingKey';
  stagingKey: string;
}

export type KnowledgeBaseWriteItem = KnowledgeBaseWriteInlineItem | KnowledgeBaseWriteStagingKeyItem;

/**
 * A one-time upload target for a file the caller wants placed into the
 * project's staging area. `stagingKey` names where the file will live under the
 * reserved `_walde/staging/` prefix in `p-{projectId}-main`, and `uploadUrl` is
 * a short-lived presigned URL scoped to that single key which the client PUTs
 * the bytes to directly, never holding tenant credentials.
 */
export interface KnowledgeBaseStagingUpload {
  stagingKey: string;
  uploadUrl: string;
}

/**
 * A catalogued asset returned by the asset catalogue listing. Each entry
 * carries the identifying fields plus the served key (the literal
 * `_walde/assets/{key}` string pre-computed server-side), the content type, and
 * the site whose rendered-content bucket the asset's bytes live in.
 */
export interface KnowledgeBaseAsset {
  id: string;
  version: number;
  name: string;
  description: string;
  contentType: string;
  assetSiteId: string;
  servedKey: string;
}

/**
 * The bytes of a single catalogued asset fetched through the authenticated
 * `kb/asset-bytes` endpoint. `encoding` is `utf-8` for text content types and
 * `base64` otherwise, mirroring the `fetch` contract.
 */
export interface KnowledgeBaseAssetBytes {
  contentType: string;
  encoding: 'utf-8' | 'base64';
  content: string;
}

/**
 * The result of downloading an asset into the local filesystem: the absolute
 * path the bytes were written to and the asset's content type.
 */
export interface KnowledgeBaseAssetDownloadResult {
  destPath: string;
  contentType: string;
}
