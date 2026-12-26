import { pathToFileURL } from 'url';

import { cloudFileLoadError } from '@/sdk/domain/entities/cloud-class-file';

/** Imports a file of the cloud code. A module that throws is an error of its file, which its own message may not name. */
export async function importCloudModule(filePath: string): Promise<object> {
  try {
    const loadedModule: unknown = await import(pathToFileURL(filePath).href);
    return loadedModule as object;
  } catch (error) {
    throw cloudFileLoadError(filePath, error);
  }
}
