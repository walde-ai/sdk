import { File } from '@/sdk/domain/entities';

/** What a built folder holds: the files to publish, and the entries that are never published, by their name or as a link by its target. */
export interface PublishableFolder<T = File> {
  readonly files: T[];
  /** Relative to the folder. A folder that is left out is named once, without what it holds. */
  readonly leftOut: string[];
}

/** Lists a built folder by the rule of what is published, without reading the files. */
export interface BuiltUiLister {
  /** The files are their paths relative to the folder. */
  listFolder(directoryPath: string): Promise<PublishableFolder<string>>;
}

/**
 * Port for reading files from the filesystem
 */
export interface FileSystemReader {
  /**
   * Recursively reads all files from a directory
   * @param directoryPath - The path to the directory to read
   * @returns Array of File entities with relative paths
   */
  readAllFiles(directoryPath: string): Promise<File[]>;
}
