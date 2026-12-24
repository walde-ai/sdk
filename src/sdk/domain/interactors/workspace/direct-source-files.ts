import * as path from 'path';

/** The TypeScript files directly under a directory, `index.ts` excluded, sorted. */
export function directSourceFiles(directory: string, listedPaths: readonly string[]): string[] {
  const normalized = path.resolve(directory);
  return listedPaths
    .filter((filePath) => {
      const resolved = path.resolve(filePath);
      const base = path.basename(resolved);
      return path.dirname(resolved) === normalized && base.endsWith('.ts') && base !== 'index.ts';
    })
    .sort();
}
