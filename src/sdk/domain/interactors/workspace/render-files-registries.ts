import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import {
  renderClassRegistries,
  writeClassRegistries,
  type ClassRegistryEntry,
  type ClassRegistryKind,
  type RenderedClassRegistries,
} from './render-class-registries';

/** The registries the frontend's `walde.files('<name>')` is typed from. */
const FILES_REGISTRY: ClassRegistryKind = {
  directory: 'files',
  interfaceName: 'WaldeFilesRegistry',
  member: 'stores',
  cloudRegistryRelativePath: 'dev/cloud/src/walde-files-registry.ts',
  uiBlockBegin: '// Begin Walde file stores (auto-managed)',
  uiBlockEnd: '// End Walde file stores (auto-managed)',
};

/** Renders the two registries of the project's file stores. */
export function renderFilesRegistries(stores: ReadonlyArray<ClassRegistryEntry>): RenderedClassRegistries {
  return renderClassRegistries(FILES_REGISTRY, stores);
}

/** Writes the two registries of the project's file stores where they differ from disk. */
export async function writeFilesRegistries(params: {
  readonly scaffoldingRepo: IScaffoldingRepo;
  readonly targetPath: string;
  readonly stores: ReadonlyArray<ClassRegistryEntry>;
}): Promise<void> {
  const { stores, ...target } = params;
  await writeClassRegistries({ ...target, kind: FILES_REGISTRY, entries: stores });
}
