import { err, ok } from '@/std';
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { FilesDefinition } from '@/sdk/domain/entities/files-definition';
import type { WaldeUploadTarget } from '@/sdk/domain/entities/file';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { IFilesTargetSigner } from '@/sdk/domain/ports/out/files-target-signer';
import { guardFilesAccess } from './guard-files-access';

/** What minting an upload target needs: the handler's grants, the signer of the site, and the invocation's logger. */
export interface MintUploadTargetDependencies {
  readonly grants: WaldeGrantSet;
  readonly signer: IFilesTargetSigner;
  readonly logger: ITaskLogger;
}

/** One upload target, its path and content type already validated by the future. */
export interface MintUploadTargetInput {
  readonly definition: FilesDefinition;
  readonly path: string;
  readonly contentType: string;
}

/**
 * `MintUploadTarget` lets a page upload one file straight to the storage:
 * it needs `write`, refuses a content type the store's `accept` does not
 * match (on a public store every entry is a member of the closed list, so
 * the same check keeps an unsafe type out), and then signs a ten-minute
 * form pinning the key, that exact content type, and sizes from 1 byte to
 * the store's `maxSizeBytes`. The storage itself enforces the form, so a
 * visitor can upload nothing else with it.
 */
export class MintUploadTarget {
  constructor(private readonly dependencies: MintUploadTargetDependencies) {}

  async execute(input: MintUploadTargetInput): Promise<Result<WaldeUploadTarget, WaldeError>> {
    const { definition, path, contentType } = input;
    const refused = guardFilesAccess(definition, 'write', this.dependencies.grants);
    if (refused !== null) {
      return err(refused);
    }
    const refusedType = definition.validateContentType(contentType, path);
    if (refusedType !== null) {
      return err(refusedType);
    }
    const signed = await this.dependencies.signer.uploadTarget({
      store: definition.name,
      prefix: definition.prefix,
      path,
      contentType,
      maxSizeBytes: definition.maxSizeBytes,
      logger: this.dependencies.logger,
    });
    if (signed.isErr()) {
      return err(signed.unwrapErr());
    }
    const target = signed.unwrap();
    return ok({ path, method: 'POST', url: target.url, fields: target.fields, expiresAt: target.expiresAt });
  }
}
