import { WaldeGrant } from './grant/walde-grant';
import type { WaldeGrantKind } from './grant/grant-kinds';
import type { WaldeFilesClass } from './files';
import { FilesDefinitionReader, isWaldeFilesClass } from './files-definition-reader';

/** The grant kind string for file stores. */
export const FILES_GRANT_KIND_NAME = 'files' as const;

/**
 * The capabilities a file store grant offers: `read` (`get`, `read`,
 * `list`, `downloadTarget`) and `write` (`put`, `delete`).
 */
export type WaldeFilesCapability = 'read' | 'write';

/** The canonical order of file store capabilities: `read`, then `write`. */
export const FILES_CAPABILITIES: readonly WaldeFilesCapability[] = Object.freeze(['read', 'write']);

function canonicalFilesCapabilities<TCapability extends WaldeFilesCapability>(
  capabilities: readonly TCapability[],
): TCapability[] {
  return FILES_CAPABILITIES.filter((capability): capability is TCapability =>
    capabilities.includes(capability as TCapability),
  );
}

/**
 * A frozen grant over a `WaldeFiles` subclass, built through
 * `<Files>.grant()` and extended with `.read()` and `.write()`.
 */
export class WaldeFilesGrant<
  TFilesClass extends WaldeFilesClass,
  TCapability extends WaldeFilesCapability,
> extends WaldeGrant<typeof FILES_GRANT_KIND_NAME, TFilesClass, TCapability> {
  constructor(resource: TFilesClass, capabilities: readonly TCapability[]) {
    super(FILES_GRANT_KIND_NAME, resource, canonicalFilesCapabilities(capabilities));
    Object.freeze(this);
  }

  read(): WaldeFilesGrant<TFilesClass, TCapability | 'read'> {
    return new WaldeFilesGrant<TFilesClass, TCapability | 'read'>(this.resource, [...this.capabilities, 'read']);
  }

  write(): WaldeFilesGrant<TFilesClass, TCapability | 'write'> {
    return new WaldeFilesGrant<TFilesClass, TCapability | 'write'>(this.resource, [...this.capabilities, 'write']);
  }
}

/** Registry entry for the `files` grant kind. */
export const FILES_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: FILES_GRANT_KIND_NAME,
  capabilities: FILES_CAPABILITIES,
  isResource: (value: unknown): boolean => isWaldeFilesClass(value),
  resourceName: (resource: unknown): string => new FilesDefinitionReader().fromClass(resource).name,
  noun: 'file store',
});
