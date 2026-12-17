import { existsSync } from 'fs';
import path from 'path';

/**
 * The cloud package a path belongs to: the nearest directory, the path
 * itself included, that holds a `package.json`, or `null` when no ancestor
 * holds one. The descriptor runner and the bundle builder both resolve the
 * project's modules from it.
 */
export function findCloudPackageDirectory(fromDirectoryPath: string): string | null {
  let current = path.resolve(fromDirectoryPath);
  while (true) {
    if (existsSync(path.join(current, 'package.json'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}
