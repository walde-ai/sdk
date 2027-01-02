import { readFileSync } from 'node:fs';
import * as path from 'node:path';

import type { TaskSite } from '@/sdk/domain/entities/task-context';

/** Where `walde dev` writes the address that Vite prints, below the folder of the cloud code. */
export const LOCAL_SITE_URL_FILE = path.join('.walde', 'site-url');

/** The address of Vite when nothing else is configured. */
export const DEFAULT_LOCAL_SITE_URL = 'http://localhost:5173';

/**
 * The stage of a task under `walde dev`. The file is read for every
 * invocation: Vite can print its address after the dev server started, and
 * a changed task restarts the dev server but not Vite.
 */
export function localTaskSite(cloudDirectory: string): TaskSite {
  return Object.freeze({ url: readLocalSiteUrl(path.join(cloudDirectory, LOCAL_SITE_URL_FILE)) ?? DEFAULT_LOCAL_SITE_URL });
}

function readLocalSiteUrl(file: string): string | null {
  try {
    const url = readFileSync(file, 'utf8').trim();
    return url === '' ? null : url;
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}
