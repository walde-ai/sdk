import { emptyFolderError } from '@/sdk/domain/interactors/ui/upload-ui-from-folder';
import type { BuiltUiLister } from '@/sdk/domain/ports/out/file-system-reader';

/** Files that a project's source folder holds at its top level, and the output of a build seldom does. */
const SOURCE_MARKERS: readonly string[] = ['package.json', 'walde.json'];

export interface BuiltUiCheck {
  /** The files at the folder's top level that make it look like a source folder; none for a built one. */
  readonly sourceMarkers: readonly string[];
}

/**
 * Checks a built UI folder before anything is uploaded, by the rule of the
 * upload itself: a folder without a file to publish fails, and so does a link
 * that leads nowhere or in a circle.
 */
export class CheckBuiltUi {
  constructor(private readonly lister: BuiltUiLister) {}

  async execute(directoryPath: string): Promise<BuiltUiCheck> {
    const { files, leftOut } = await this.lister.listFolder(directoryPath);
    if (files.length === 0) {
      throw emptyFolderError(leftOut);
    }
    return { sourceMarkers: SOURCE_MARKERS.filter((name) => files.includes(name)) };
  }
}
