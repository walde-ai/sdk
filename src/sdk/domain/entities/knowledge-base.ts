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

/**
 * The result of reading a staged attachment for the current conversation. The
 * `refKey` is always present: the opaque handle naming the object durably
 * written under `chat-attachments/{tenantId}/{chatId}/{refKey}`, held by the
 * tool and the persistence adapter and never surfaced to the model.
 *
 * The bytes reach the caller in one of two mutually-exclusive shapes. For an
 * attachment small enough to fit a Lambda response, `encoding` (`utf-8` for
 * text content types, `base64` otherwise) and `content` (the encoded payload)
 * carry the bytes inline — the exact shape `fetch` established. For an
 * attachment too large for a Lambda response (AWS Lambda caps a synchronous
 * response payload at 6 MiB, and a multi-megabyte file base64-encoded into the
 * JSON body blows past that), `encoding`/`content` are absent and
 * `downloadUrl` carries a short-lived presigned `GET` to the durable object;
 * the caller `fetch`es the bytes over HTTPS once. Either form resolves the
 * read; the caller must check which fields are present.
 */
export interface KnowledgeBaseReadAttachmentResult {
  contentType: string;
  refKey: string;
  encoding?: 'utf-8' | 'base64';
  content?: string;
  downloadUrl?: string;
}

/**
 * The handle to an item's bytes given to `ingest`. For a stored file it is a
 * `stagingKey` naming an object the caller placed under `_walde/staging/`; for
 * an item that is not a stored file it is the `content` itself. Mirrors the
 * agent-harness `IngestItem` shape so the two packages stay structurally
 * identical without the SDK depending on `@walde.ai/agent-harness`.
 */
export type IngestItem =
  | { type: 'stagingKey'; stagingKey: string }
  | { type: 'content'; content: string };

/**
 * What the caller knows about the item being ingested: the `caller` (a free
 * string identifying the ingestion origin, e.g. `agentAttachment`), an explicit
 * `null` `kind` when unknown, free-form `circumstances`, and the working
 * `siteId` (the empty string when the caller has none).
 */
export interface IngestContext {
  caller: string;
  kind: string | null;
  circumstances: Record<string, unknown>;
  siteId: string;
}

/**
 * A caller that received a clarification answers by invoking `ingest` again with
 * the answer and the `workSoFar` token the clarification returned.
 */
export interface IngestResume {
  workSoFar: string;
  answer: string;
}

/**
 * A terminal `ingest` outcome: `ingested`, whose payload is the catalog record,
 * or `clarification`, whose payload is a single question and a `workSoFar`
 * token naming a persisted run the caller resumes with the answer.
 */
export type IngestOutcome =
  | { type: 'ingested'; record: KnowledgeBaseCatalogRecord }
  | { type: 'clarification'; question: string; workSoFar: string };

/**
 * A polled delivery starts `pending`, then resolves to a terminal outcome. This
 * is the value `getDelivery` returns and the `delivery` field `ingest` returns
 * alongside the `deliveryToken`.
 */
export type IngestionDelivery = { type: 'pending' } | IngestOutcome;
