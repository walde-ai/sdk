import { lstat, open, readdir, realpath, stat } from 'fs/promises';
import { isAbsolute, join, relative, sep } from 'path';
import { File } from '@/sdk/domain/entities';
import type { BuiltUiLister, PublishableFolder } from '@/sdk/domain/ports/out/file-system-reader';
import { WaldeLocalError, WaldeValidationError } from '@/sdk/domain/errors';

/** The one dot name that exists to be public (RFC 8615). */
const PUBLIC_DOT_NAME = '.well-known';

/** A file to publish: its path in the built folder, and where it lies once every link is followed. */
interface ListedFile {
  readonly path: string;
  readonly realPath: string;
}

/** A folder on the way down: its path in the built folder, its real path, and the real paths of those that hold it. */
interface ListedDirectory extends ListedFile {
  readonly parents: readonly string[];
}

/**
 * Reads the built UI folder.
 *
 * Everything in it is published, whatever its name, but for the entries
 * below, which the caller gets by name:
 *
 * - Dot names other than `.well-known`. They hold configuration, history and
 *   secrets (`.env`, `.git`, `.npmrc`), and a list of the known ones would
 *   publish the first one that it does not know.
 * - `node_modules` beside a `package.json`: the installed packages of a UI
 *   that is pushed from its source folder. Without a `package.json` it is
 *   output of the build.
 * - Links that lead to such a name, or out of the workspace. A link gets a
 *   public name of its own, so what counts is where its target really lies.
 *
 * Other links are followed. One that leads nowhere or in a circle fails by
 * its path.
 */
export class FileSystemLocalFilesReader implements BuiltUiLister {
  /**
   * @param workspaceRoot - The folder in which a link may lead anywhere but
   *   to a private name. With `undefined` no link may leave the built folder.
   */
  constructor(private readonly workspaceRoot: string | undefined) {}

  /**
   * @param directoryPath - The path to the directory to read
   */
  public async readFolder(directoryPath: string): Promise<PublishableFolder> {
    return await this.reading(directoryPath, async () => {
      const { files, leftOut } = await this.walk(directoryPath);
      const contents: File[] = [];
      for (const file of files) {
        contents.push(new File(file.path, await readListedFile(file)));
      }
      return { files: contents, leftOut };
    });
  }

  /** What `readFolder` would read, without the contents. */
  public async listFolder(directoryPath: string): Promise<PublishableFolder<string>> {
    return await this.reading(directoryPath, async () => {
      const { files, leftOut } = await this.walk(directoryPath);
      return { files: files.map(({ path }) => path), leftOut };
    });
  }

  private async reading<T>(directoryPath: string, read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof WaldeValidationError) {
        throw error;
      }
      throw new WaldeLocalError('Failed to read the built UI folder', error as Error, { directoryPath, workspaceRoot: this.workspaceRoot });
    }
  }

  private async walk(directoryPath: string): Promise<PublishableFolder<ListedFile>> {
    const builtFolder = await realpath(directoryPath);
    // The built folder comes first: what lies in it is published anyway, also
    // when the folder itself is below a private name, such as `.output/public`.
    const borders = [builtFolder, ...(this.workspaceRoot !== undefined ? [await realpath(this.workspaceRoot)] : [])];
    const folder: PublishableFolder<ListedFile> = { files: [], leftOut: [] };
    await listDirectory({ path: '', realPath: builtFolder, parents: [] }, borders, folder);
    return folder;
  }
}

async function listDirectory(directory: ListedDirectory, borders: readonly string[], folder: PublishableFolder<ListedFile>): Promise<void> {
  const parents = [...directory.parents, directory.realPath];
  for (const entry of await readdir(directory.realPath)) {
    const path = join(directory.path, entry);
    if (await isNeverPublished(directory.realPath, entry)) {
      folder.leftOut.push(path);
      continue;
    }
    const location = join(directory.realPath, entry);
    const realPath = await followLinks(location, path);
    if (realPath !== location && !(await mayBeLinked(realPath, borders))) {
      folder.leftOut.push(path);
      continue;
    }
    const stats = await stat(realPath);
    if (stats.isDirectory()) {
      if (parents.includes(realPath)) {
        throw brokenLink(path, 'leads back to a folder that holds it');
      }
      await listDirectory({ path, realPath, parents }, borders, folder);
    } else if (stats.isFile()) {
      folder.files.push({ path, realPath });
    }
  }
}

/** The rule on names, for one entry of a folder. */
async function isNeverPublished(directoryPath: string, entry: string): Promise<boolean> {
  if (entry.startsWith('.')) {
    return entry !== PUBLIC_DOT_NAME;
  }
  return entry === 'node_modules' && (await readdir(directoryPath)).includes('package.json');
}

/** Whether a link may publish its target: the rule on names holds for every name between the border and the target. */
async function mayBeLinked(realPath: string, borders: readonly string[]): Promise<boolean> {
  const border = borders.find((candidate) => holds(candidate, realPath));
  if (border === undefined) {
    return false;
  }
  let directoryPath = border;
  for (const entry of relative(border, realPath).split(sep)) {
    if (await isNeverPublished(directoryPath, entry)) {
      return false;
    }
    directoryPath = join(directoryPath, entry);
  }
  return true;
}

function holds(directoryPath: string, realPath: string): boolean {
  const path = relative(directoryPath, realPath);
  // On Windows the path to another drive is absolute.
  return path.split(sep)[0] !== '..' && !isAbsolute(path);
}

async function followLinks(location: string, path: string): Promise<string> {
  try {
    return await realpath(location);
  } catch (error) {
    // The folder lists the entry, so it is a link whose target is missing.
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT') {
      throw brokenLink(path, 'leads nowhere');
    }
    if (code === 'ELOOP') {
      throw brokenLink(path, 'leads back to itself');
    }
    throw error;
  }
}

/**
 * Reads a file from where the listing found it. The opened file must be the
 * one at that path, and no name of the path a link: else something was
 * swapped after its place was judged, and the content may be a secret.
 */
async function readListedFile({ path, realPath }: ListedFile): Promise<Buffer> {
  const handle = await open(realPath, 'r');
  try {
    const opened = await handle.stat();
    if (await realpath(realPath) !== realPath || (await lstat(realPath)).ino !== opened.ino) {
      throw new WaldeValidationError(`The file ${path} in the built UI folder changed while it was read, so the UI was not uploaded. Push again.`, { path });
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

function brokenLink(path: string, fault: string): WaldeValidationError {
  return new WaldeValidationError(`The link ${path} in the built UI folder ${fault}, so nothing was uploaded. Remove the link, or repair it.`, { path });
}
