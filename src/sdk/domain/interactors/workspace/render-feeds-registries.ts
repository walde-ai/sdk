import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import {
  renderClassRegistries,
  writeClassRegistries,
  type ClassRegistryEntry,
  type ClassRegistryKind,
  type RenderedClassRegistries,
} from './render-class-registries';

/** The registries the frontend's `walde.feed('<name>')` is typed from. */
const FEEDS_REGISTRY: ClassRegistryKind = {
  directory: 'feeds',
  interfaceName: 'WaldeFeedsRegistry',
  member: 'feeds',
  cloudRegistryRelativePath: 'dev/cloud/src/walde-feeds-registry.ts',
  uiBlockBegin: '// Begin Walde feeds (auto-managed)',
  uiBlockEnd: '// End Walde feeds (auto-managed)',
};

/** Renders the two registries of the project's feeds. */
export function renderFeedsRegistries(feeds: ReadonlyArray<ClassRegistryEntry>): RenderedClassRegistries {
  return renderClassRegistries(FEEDS_REGISTRY, feeds);
}

/** Writes the two registries of the project's feeds where they differ from disk. */
export async function writeFeedsRegistries(params: {
  readonly scaffoldingRepo: IScaffoldingRepo;
  readonly targetPath: string;
  readonly feeds: ReadonlyArray<ClassRegistryEntry>;
}): Promise<void> {
  const { feeds, ...target } = params;
  await writeClassRegistries({ ...target, kind: FEEDS_REGISTRY, entries: feeds });
}
