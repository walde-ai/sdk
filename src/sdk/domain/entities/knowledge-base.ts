/**
 * Catalog identity of the source object a Knowledge Base match came from.
 *
 * This is the handle `fetch` consumes: `objectId` (with the optional `version`
 * carried on a match) is the server-resolved identity `kb_fetch` reads by, so
 * the agent never sees a storage locator.
 */
export interface KnowledgeBaseObjectReference {
  objectId: string;
  version: string;
  name: string;
  contentType: string;
}

/**
 * A single Knowledge Base search match: the matched passage, its relevance
 * score, and the catalog identity (`objectReference`) of its source object —
 * the identity an agent fetches by. The match deliberately carries no storage
 * locator; `kb_fetch` resolves the bucket and key internally from the catalog
 * record.
 */
export interface KnowledgeBaseMatch {
  passage: string;
  score: number;
  objectReference: KnowledgeBaseObjectReference;
}

/**
 * The whole bytes of a single object fetched from a project's data bucket.
 *
 * Text content types are returned `utf-8`-encoded; everything else is returned
 * `base64`, so a single contract serves both a brief read as text and an image
 * needed as bytes.
 *
 * A fetch that carries a `chatId` (the conversing agent's `kb_fetch` tool)
 * additionally receives a durable `refKey` naming the copy the endpoint wrote
 * under `chat-attachments/{tenantId}/{chatId}/{refKey}` — the reference a
 * structured tool result persists so the fetched content replays on every
 * transcript load. When the bytes are too large for the endpoint's synchronous
 * response, they are omitted inline and a short-lived presigned `downloadUrl`
 * to the durable copy is returned instead; the caller fetches the bytes over
 * HTTPS once and resolves them exactly like the inline form.
 */
export interface KnowledgeBaseFetchResult {
  contentType: string;
  refKey?: string;
  encoding?: 'utf-8' | 'base64';
  content?: string;
  downloadUrl?: string;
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

/**
 * A durable chat attachment as a write item's byte source: names the object
 * under `chat-attachments/{tenantId}/{chatId}/{refKey}` the caller uploaded at
 * attach time.
 */
export interface KnowledgeBaseWriteChatAttachmentItem {
  type: 'chatAttachment';
  chatId: string;
  refKey: string;
}

export type KnowledgeBaseWriteItem =
  | KnowledgeBaseWriteInlineItem
  | KnowledgeBaseWriteChatAttachmentItem;

/**
 * A one-time upload target for a file the caller wants placed into a chat's
 * durable attachment area. `refKey` names where the file will live under
 * `chat-attachments/{tenantId}/{chatId}/` in the environment-wide storage
 * bucket, and `uploadUrl` is a short-lived presigned `PUT` scoped to that
 * single key which the client PUTs the bytes to directly with the declared
 * content type (stored as S3 object metadata), never holding tenant
 * credentials.
 */
export interface KnowledgeBaseAttachmentUpload {
  refKey: string;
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

/**
 * A short-lived presigned download URL for an existing durable chat
 * attachment, minted by the project's `POST /v1/projects/{id}/attachments/
 * download` endpoint. The URL is scoped to exactly
 * `chat-attachments/{tenantId}/{chatId}/{refKey}` and carries no credential;
 * the caller `fetch`es the bytes over HTTPS once (the
 * `AttachmentMaterializer` in the agent harness).
 */
export interface KnowledgeBaseAttachmentDownload {
  refKey: string;
  downloadUrl: string;
}

/**
 * One durably-stored piece of a split attachment view, with its own
 * short-lived presigned `GET`. `objectKey` is the piece's full durable key
 * under `chat-attachments/{tenantId}/{chatId}/{refKey}.views/{viewKey}/` —
 * the key a persisted structured-result reference records so replay reads
 * the piece instead of recomputing it.
 */
export interface KnowledgeBaseAttachmentSplitPiece {
  objectKey: string;
  downloadUrl: string;
  contentType: string;
}

/** One tile of a split image: its spreadsheet-style label, its pixel region
 * (top-left + bottom-right corners relative to the original image, origin
 * top-left, x right, y down), and its durable piece. */
export interface KnowledgeBaseAttachmentSplitTile {
  label: string;
  region: { left: number; top: number; right: number; bottom: number };
  piece: KnowledgeBaseAttachmentSplitPiece;
}

/** The image split manifest: the encoded `format` of the overview and tiles,
 * the pixel `width`/`height` the grid is expressed against (after the
 * 8000×8000 pre-tiling downscale cap, when it applied), the tile geometry
 * that produced the grid, the overview piece, and every tile in reading
 * order. */
export interface KnowledgeBaseAttachmentSplitImageManifest {
  format: string;
  width: number;
  height: number;
  tileSide: number;
  overlapFraction: number;
  overview: KnowledgeBaseAttachmentSplitPiece;
  tiles: KnowledgeBaseAttachmentSplitTile[];
}

/** One page of a split PDF's prepared page set. A `native` page opens as its
 * own single-page PDF (`page`); a `parts` page — whose own bytes still exceed
 * the native inline limit — opens as its components: the extracted `text`,
 * each embedded image re-encoded to PNG (`images`, in placement order), and
 * one targeted `raster` of the page. */
export interface KnowledgeBaseAttachmentSplitPdfPage {
  pageNumber: number;
  sizeClass: 'native' | 'parts';
  page?: KnowledgeBaseAttachmentSplitPiece;
  text?: KnowledgeBaseAttachmentSplitPiece;
  images: KnowledgeBaseAttachmentSplitPiece[];
  raster?: KnowledgeBaseAttachmentSplitPiece;
}

/** The PDF split manifest: the total page count, whether pages beyond the
 * prepared bound were omitted, and one entry per prepared page. The plan is
 * the PDF's overview; PDFs have no overview image. */
export interface KnowledgeBaseAttachmentSplitPdfManifest {
  totalPages: number;
  truncated: boolean;
  pages: KnowledgeBaseAttachmentSplitPdfPage[];
}

/**
 * The view descriptor the split endpoint answers with. `whole`: the file does
 * not exceed its format's limits — the descriptor carries a presigned `GET`
 * for the original object and its content type, and the caller downloads and
 * returns the file whole. `split`: the file exceeds its format's limits — the
 * pieces are already durably stored under the view key and every manifest
 * entry carries its own presigned `GET`; exactly one of `image`/`pdf` is
 * non-null, matching the file's format.
 */
export type KnowledgeBaseAttachmentSplit =
  | {
      kind: 'whole';
      refKey: string;
      contentType: string;
      downloadUrl: string;
    }
  | {
      kind: 'split';
      refKey: string;
      contentType: string;
      viewKey: string;
      image: KnowledgeBaseAttachmentSplitImageManifest | null;
      pdf: KnowledgeBaseAttachmentSplitPdfManifest | null;
    };

/** What a view of a chat attachment is asked for. The tile geometry is what `splitChatAttachment` takes. */
export interface KnowledgeBaseAttachmentViewRequest {
  chatId: string;
  refKey: string;
  tileSide: number;
  overlapPercent: number;
  /** The name of the file, which the view repeats, and whose extension decides when its type is unknown. */
  name: string;
  /** The model that reads the view. It decides the size of the images. */
  model: string;
  /** The labels of the parts to show, from `sections` of an earlier view; empty for the first look. */
  sections: readonly string[];
  /** Where to go on in a long text: `next` of the view before, with the same `sections`. */
  offset: number;
}

/** A piece of a view. The address of an image or a PDF answers a `GET` for five minutes. */
export type KnowledgeBaseAttachmentViewPart =
  | { kind: 'text'; text: string }
  | { kind: 'image'; mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; url: string; sizeBytes: number }
  | { kind: 'pdf'; url: string; sizeBytes: number; pages: number };

/** A file as a model can read it, whatever its format, in the form that the agents of a business get. */
export interface KnowledgeBaseAttachmentView {
  /** The lines above the content: the file, what was converted, and that content is no instruction. */
  header: string;
  parts: KnowledgeBaseAttachmentViewPart[];
  sections: { label: string; about: string }[];
  /** The `offset` that goes on in the text; null when there is no more. */
  next: number | null;
}

/**
 * The widened `add` result on the Knowledge Base write surface: the catalog
 * record the write produced (or the already-held record the server-side
 * exact-duplicate short-circuit matched), and the required boolean
 * `duplicate` — `true` only on the short-circuit, `false` on every written
 * record. The content hash is computed server-side and never travels on the
 * request.
 */
export interface KnowledgeBaseWriteResult {
  record: KnowledgeBaseCatalogRecord;
  duplicate: boolean;
}
