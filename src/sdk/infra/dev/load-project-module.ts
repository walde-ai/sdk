import { pathToFileURL } from 'url';

/** The module of a file for a reader that reports a file which does not load; it answers the module or throws what the import threw. */
export async function loadProjectModule(filePath: string): Promise<() => object> {
  try {
    const loaded = await import(pathToFileURL(filePath).href) as object;
    return () => loaded;
  } catch (error) {
    return () => { throw error; };
  }
}
