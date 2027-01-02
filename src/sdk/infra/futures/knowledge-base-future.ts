import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import {
  KnowledgeBaseAsset,
  KnowledgeBaseAssetBytes,
  KnowledgeBaseAssetDownloadResult,
  KnowledgeBaseCatalogRecord,
  KnowledgeBaseFetchResult,
  KnowledgeBaseFolderItem,
  KnowledgeBaseMatch,
  KnowledgeBaseAttachmentUpload,
  KnowledgeBaseAttachmentDownload,
  KnowledgeBaseAttachmentSplit,
  KnowledgeBaseAttachmentView,
  KnowledgeBaseAttachmentViewRequest,
  KnowledgeBaseStructure,
  KnowledgeBaseThingVersion,
  KnowledgeBaseWriteItem,
  KnowledgeBaseWriteResult,
} from '@/sdk/domain/entities/knowledge-base';
import { KnowledgeBaseRepository } from '@/sdk/domain/ports/out/knowledge-base-repository';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

export class KnowledgeBaseSearchFuture extends Future<KnowledgeBaseMatch[], WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
      params: { query: string; limit: number };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseMatch[], string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.search(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseFetchFuture extends Future<KnowledgeBaseFetchResult, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
      params: { id: string; version?: string; chatId?: string };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseFetchResult, string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.fetch(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseStructureFuture extends Future<KnowledgeBaseStructure, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseStructure, string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.structure(this.input.projectId));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseItemsFuture extends Future<KnowledgeBaseFolderItem[], WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
      params: { path: string; kind: string };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseFolderItem[], string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.items(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseAddFuture extends Future<KnowledgeBaseWriteResult, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
      params: {
        version: number;
        id?: string;
        item: KnowledgeBaseWriteItem;
        path: string;
        kind: string;
        name: string;
        description: string;
        labels: string[];
        embed: boolean;
        siteId?: string;
      };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseWriteResult, string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.add(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseRemoveFuture extends Future<KnowledgeBaseThingVersion, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
      params: { id: string };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseThingVersion, string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.remove(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseAttachmentUploadFuture extends Future<KnowledgeBaseAttachmentUpload, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
      params: { chatId: string; fileName: string; contentType: string; sizeBytes?: number };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseAttachmentUpload, string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.requestAttachmentUpload(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseAssetListFuture extends Future<KnowledgeBaseAsset[], WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseAsset[], string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.listAssets(this.input.projectId));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

/**
 * The result of downloading an asset into the local filesystem: the absolute
 * path the bytes were written to and the asset's content type, so the caller
 * can treat the written file correctly.
 */
export type { KnowledgeBaseAssetDownloadResult } from '@/sdk/domain/entities/knowledge-base';

export class KnowledgeBaseAssetDownloadFuture extends Future<KnowledgeBaseAssetDownloadResult, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
      params: { id: string; destPath: string; version?: number };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseAssetDownloadResult, string>> {
    try {
      const bytes: KnowledgeBaseAssetBytes = await this.input.knowledgeBaseRepo.fetchAssetBytes(
        this.input.projectId,
        { id: this.input.params.id, version: this.input.params.version },
      );

      const body = bytes.encoding === 'utf-8'
        ? Buffer.from(bytes.content, 'utf-8')
        : Buffer.from(bytes.content, 'base64');

      let fsPromises;
      try {
        fsPromises = await import('fs/promises');
      } catch {
        return err('Asset download is not supported in browser contexts. Use the Node admin client.');
      }

      await fsPromises.writeFile(this.input.params.destPath, body);
      return ok({ destPath: this.input.params.destPath, contentType: bytes.contentType });
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseAttachmentDownloadFuture extends Future<KnowledgeBaseAttachmentDownload, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
      params: { chatId: string; refKey: string };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseAttachmentDownload, string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.downloadChatAttachment(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseAttachmentSplitFuture extends Future<KnowledgeBaseAttachmentSplit, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
      params: { chatId: string; refKey: string; tileSide: number; overlapPercent: number };
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseAttachmentSplit, string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.splitChatAttachment(this.input.projectId, this.input.params));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseAttachmentViewFuture extends Future<KnowledgeBaseAttachmentView | null, WaldeAdmin> {
  constructor(
    private readonly input: {
      parent: WaldeAdmin;
      knowledgeBaseRepo: KnowledgeBaseRepository;
      projectId: string;
      request: KnowledgeBaseAttachmentViewRequest;
    }
  ) {
    super({ parent: input.parent });
  }

  async resolve(): Promise<Result<KnowledgeBaseAttachmentView | null, string>> {
    try {
      return ok(await this.input.knowledgeBaseRepo.viewChatAttachment(this.input.projectId, this.input.request));
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}

export class KnowledgeBaseFuture extends Future<never, WaldeAdmin> {
  private readonly knowledgeBaseRepo: KnowledgeBaseRepository;
  private readonly projectId: string;

  constructor({
    parent,
    knowledgeBaseRepo,
    projectId,
  }: {
    parent: WaldeAdmin;
    knowledgeBaseRepo: KnowledgeBaseRepository;
    projectId: string;
  }) {
    super({ parent });
    this.knowledgeBaseRepo = knowledgeBaseRepo;
    this.projectId = projectId;
  }

  search(params: { query: string; limit: number }): KnowledgeBaseSearchFuture {
    if (!params.query || params.query.trim() === '') {
      throw new WaldeConfigurationError('query is required and must be non-empty');
    }
    if (!Number.isInteger(params.limit) || params.limit <= 0) {
      throw new WaldeConfigurationError('limit is required and must be a positive integer');
    }
    return new KnowledgeBaseSearchFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
      params: { query: params.query, limit: params.limit },
    });
  }

  fetch(params: { id: string; version?: string; chatId?: string }): KnowledgeBaseFetchFuture {
    if (!params.id || params.id.trim() === '') {
      throw new WaldeConfigurationError('id is required and must be non-empty');
    }
    if (params.version !== undefined && (typeof params.version !== 'string' || params.version.trim() === '')) {
      throw new WaldeConfigurationError('version, when provided, must be a non-empty string');
    }
    if (params.chatId !== undefined && (typeof params.chatId !== 'string' || params.chatId.trim() === '')) {
      throw new WaldeConfigurationError('chatId, when provided, must be a non-empty string');
    }
    return new KnowledgeBaseFetchFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
      params: {
        id: params.id,
        ...(params.version !== undefined ? { version: params.version } : {}),
        ...(params.chatId !== undefined ? { chatId: params.chatId } : {}),
      },
    });
  }

  structure(): KnowledgeBaseStructureFuture {
    return new KnowledgeBaseStructureFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
    });
  }

  items(params: { path: string; kind: string }): KnowledgeBaseItemsFuture {
    if (typeof params.path !== 'string') {
      throw new WaldeConfigurationError('path is required and must be a string');
    }
    if (!params.kind || params.kind.trim() === '') {
      throw new WaldeConfigurationError('kind is required and must be non-empty');
    }
    return new KnowledgeBaseItemsFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
      params,
    });
  }

  add(params: {
    version: number;
    id?: string;
    item: KnowledgeBaseWriteItem;
    path: string;
    kind: string;
    name: string;
    description: string;
    labels: string[];
    embed: boolean;
    siteId?: string;
  }): KnowledgeBaseAddFuture {
    if (!Number.isInteger(params.version) || params.version <= 0) {
      throw new WaldeConfigurationError('version is required and must be a positive integer');
    }
    if (typeof params.path !== 'string') {
      throw new WaldeConfigurationError('path is required and must be a string');
    }
    if (!params.kind || params.kind.trim() === '') {
      throw new WaldeConfigurationError('kind is required and must be non-empty');
    }
    if (!params.name || params.name.trim() === '') {
      throw new WaldeConfigurationError('name is required and must be non-empty');
    }
    if (!params.description || params.description.trim() === '') {
      throw new WaldeConfigurationError('description is required and must be non-empty');
    }
    if (!Array.isArray(params.labels) || params.labels.some((label) => typeof label !== 'string')) {
      throw new WaldeConfigurationError('labels is required and must be an array of strings');
    }
    if (typeof params.embed !== 'boolean') {
      throw new WaldeConfigurationError('embed is required and must be a boolean');
    }
    if (params.id !== undefined && params.id.trim() === '') {
      throw new WaldeConfigurationError('id, when provided, must be non-empty');
    }
    if (params.siteId !== undefined && params.siteId.trim() === '') {
      throw new WaldeConfigurationError('siteId, when provided, must be non-empty');
    }
    if (params.item.type === 'inline' && typeof params.item.content !== 'string') {
      throw new WaldeConfigurationError('item.content is required when item.type is inline');
    }
    if (params.item.type === 'chatAttachment' && (!params.item.chatId || params.item.chatId.trim() === '')) {
      throw new WaldeConfigurationError('item.chatId is required when item.type is chatAttachment');
    }
    if (params.item.type === 'chatAttachment' && (!params.item.refKey || params.item.refKey.trim() === '')) {
      throw new WaldeConfigurationError('item.refKey is required when item.type is chatAttachment');
    }
    return new KnowledgeBaseAddFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
      params,
    });
  }

  remove(params: { id: string }): KnowledgeBaseRemoveFuture {
    if (!params.id || params.id.trim() === '') {
      throw new WaldeConfigurationError('id is required and must be non-empty');
    }
    return new KnowledgeBaseRemoveFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
      params,
    });
  }

  /**
   * Requests a one-time upload target for a chat's durable attachment area
   * against the project's `POST /v1/projects/{id}/attachments/upload`
   * endpoint. The returned `refKey` names the object the caller's `PUT` will
   * create under `chat-attachments/{tenantId}/{chatId}/`; the content type
   * travels with the `PUT` and is stored as S3 object metadata. Pass
   * `sizeBytes`, the length of the file: the platform refuses one that is too
   * large, and a member's upload needs it.
   */
  requestAttachmentUpload(params: { chatId: string; fileName: string; contentType: string; sizeBytes?: number }): KnowledgeBaseAttachmentUploadFuture {
    if (!params.chatId || params.chatId.trim() === '') {
      throw new WaldeConfigurationError('chatId is required and must be non-empty');
    }
    if (!params.fileName || params.fileName.trim() === '') {
      throw new WaldeConfigurationError('fileName is required and must be non-empty');
    }
    if (!params.contentType || params.contentType.trim() === '') {
      throw new WaldeConfigurationError('contentType is required and must be non-empty');
    }
    return new KnowledgeBaseAttachmentUploadFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
      params,
    });
  }

  listAssets(): KnowledgeBaseAssetListFuture {
    return new KnowledgeBaseAssetListFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
    });
  }

  downloadAsset(params: { id: string; destPath: string; version?: number }): KnowledgeBaseAssetDownloadFuture {
    if (!params.id || params.id.trim() === '') {
      throw new WaldeConfigurationError('id is required and must be non-empty');
    }
    if (!params.destPath || params.destPath.trim() === '') {
      throw new WaldeConfigurationError('destPath is required and must be non-empty');
    }
    if (params.version !== undefined && (!Number.isInteger(params.version) || params.version <= 0)) {
      throw new WaldeConfigurationError('version, when provided, must be a positive integer');
    }
    return new KnowledgeBaseAssetDownloadFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
      params,
    });
  }

  /**
   * Mints a short-lived presigned `GET` for an existing durable chat
   * attachment against the project's `POST /v1/projects/{id}/attachments/
   * download` endpoint — the lazy pull behind the `view_file` tool's first
   * view of a file (the `AttachmentMaterializer` fetches the bytes over
   * HTTPS once and caches them on disk).
   */
  downloadChatAttachment(params: { chatId: string; refKey: string }): KnowledgeBaseAttachmentDownloadFuture {
    if (!params.chatId || params.chatId.trim() === '') {
      throw new WaldeConfigurationError('chatId is required and must be non-empty');
    }
    if (!params.refKey || params.refKey.trim() === '') {
      throw new WaldeConfigurationError('refKey is required and must be non-empty');
    }
    return new KnowledgeBaseAttachmentDownloadFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
      params,
    });
  }

  /**
   * Asks the project's `POST /v1/projects/{id}/attachments/split` endpoint
   * whether a durable chat attachment exceeds its format's limits and, when
   * it does, prepares and durably stores the split pieces. The agents of Walde
   * ask for a view with {@link viewChatAttachment} instead. The tile geometry is required on every call (the resolved tile
   * side and overlap percent of the model that will perceive the pieces);
   * the endpoint uses it only when the file is an image.
   */
  splitChatAttachment(params: { chatId: string; refKey: string; tileSide: number; overlapPercent: number }): KnowledgeBaseAttachmentSplitFuture {
    if (!params.chatId || params.chatId.trim() === '') {
      throw new WaldeConfigurationError('chatId is required and must be non-empty');
    }
    if (!params.refKey || params.refKey.trim() === '') {
      throw new WaldeConfigurationError('refKey is required and must be non-empty');
    }
    if (!Number.isInteger(params.tileSide) || params.tileSide <= 0) {
      throw new WaldeConfigurationError('tileSide is required and must be a positive integer');
    }
    if (!Number.isInteger(params.overlapPercent) || params.overlapPercent < 0 || params.overlapPercent > 50) {
      throw new WaldeConfigurationError('overlapPercent is required and must be an integer between 0 and 50');
    }
    return new KnowledgeBaseAttachmentSplitFuture({
      parent: this.parent,
      knowledgeBaseRepo: this.knowledgeBaseRepo,
      projectId: this.projectId,
      params,
    });
  }

  /**
   * Shows a durable chat attachment as a model can read it, in the form that
   * the agents of a business get. It answers `null` for a format that the
   * platform does not open.
   */
  viewChatAttachment(request: KnowledgeBaseAttachmentViewRequest): KnowledgeBaseAttachmentViewFuture {
    if (request.chatId.trim() === '' || request.refKey.trim() === '') {
      throw new WaldeConfigurationError('chatId and refKey are required and must be non-empty');
    }
    return new KnowledgeBaseAttachmentViewFuture({ parent: this.parent, knowledgeBaseRepo: this.knowledgeBaseRepo, projectId: this.projectId, request });
  }

  async resolve(): Promise<Result<never, string>> {
    return err('KnowledgeBaseFuture is not directly resolvable; call a specific operation such as search(), structure(), or add()');
  }
}
