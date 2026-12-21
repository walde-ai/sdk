import { promises as fs } from 'fs';
import path from 'path';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudTaskSourceFile, TaskSourceKind } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/**
 * The source files of one cloud directory: `.ts` files, `index.ts` excluded,
 * sorted by name. The rule the tasks directory has always used.
 */
async function listTypeScriptFiles(directoryPath: string): Promise<string[]> {
  const entries = await fs.readdir(directoryPath, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts') && entry.name !== 'index.ts')
    .map((entry) => path.join(directoryPath, entry.name))
    .sort();
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

/**
 * The kind a task directory's files are read as. The legacy directory is
 * literally named `apis`, and its files are read as Cloud APIs even when
 * they carry no kind; every other directory is the canonical tasks one.
 */
export function taskSourceKindOfDirectory(directoryPath: string): TaskSourceKind {
  return path.basename(directoryPath) === 'apis' ? 'apis' : 'tasks';
}

/** The kind a task file is read as, decided by the directory that holds it. */
export function taskSourceKindOfFile(filePath: string): TaskSourceKind {
  return taskSourceKindOfDirectory(path.dirname(filePath));
}

/**
 * The task files of one task directory, each with the kind the directory
 * gives it. A missing directory holds none — a project of stores alone still
 * pushes — and a path that exists but is not a directory is refused.
 */
export async function listTaskFiles(directoryPath: string): Promise<CloudTaskSourceFile[]> {
  const filePaths = await listTaskSourceFiles(directoryPath);
  const sourceKind = taskSourceKindOfDirectory(directoryPath);
  return filePaths.map((filePath) => ({ filePath, sourceKind }));
}

async function listTaskSourceFiles(directoryPath: string): Promise<string[]> {
  let stat;
  try {
    stat = await fs.stat(directoryPath);
  } catch (error) {
    if (isMissing(error)) {
      return [];
    }
    throw error;
  }
  if (!stat.isDirectory()) {
    throw new WaldeConfigurationError('The task directory path must be a directory', { path: directoryPath });
  }
  return await listTypeScriptFiles(directoryPath);
}

/**
 * The handler files of the legacy APIs directory. A missing directory holds
 * no handlers, which is what lets a project of stores alone push; a path
 * that exists but is not a directory is refused.
 */
export const listHandlerFiles: (directoryPath: string) => Promise<string[]> = listTaskSourceFiles;

/**
 * The store files of the stores directory, enumerated with the rule the
 * task directory uses. A missing directory means no stores.
 */
export async function listStoreFiles(storesDirectoryPath: string): Promise<string[]> {
  try {
    const stat = await fs.stat(storesDirectoryPath);
    if (!stat.isDirectory()) {
      return [];
    }
    return await listTypeScriptFiles(storesDirectoryPath);
  } catch (error) {
    if (isMissing(error)) {
      return [];
    }
    throw error;
  }
}

/**
 * The user pool files of the user-pools directory, enumerated with the rule
 * `listStoreFiles` uses. A missing directory means no user pools.
 */
export async function listUserPoolFiles(userPoolsDirectoryPath: string): Promise<string[]> {
  try {
    const stat = await fs.stat(userPoolsDirectoryPath);
    if (!stat.isDirectory()) {
      return [];
    }
    return await listTypeScriptFiles(userPoolsDirectoryPath);
  } catch (error) {
    if (isMissing(error)) {
      return [];
    }
    throw error;
  }
}

/**
 * The chart files of the charts directory (`dev/cloud/src/charts`, beside
 * the stores directory), enumerated with the rule `listStoreFiles` uses. A
 * missing directory means no charts.
 */
export const listChartFiles: (chartsDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The ledger files of the ledgers directory (`dev/cloud/src/ledgers`,
 * beside the stores directory), enumerated with the rule `listStoreFiles`
 * uses. A missing directory means no ledgers.
 */
export const listLedgerFiles: (ledgersDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The preset files of the presets directory: every `.ts` file directly under
 * it, `index.ts` excluded, enumerated with the rule `listStoreFiles` uses.
 * Subdirectories hold a preset's helper modules and are not read. A missing
 * directory means no presets.
 */
export async function listPresetFiles(presetsDirectoryPath: string): Promise<string[]> {
  return await listUserPoolFiles(presetsDirectoryPath);
}

/**
 * The presets directory of a project: `presets`, the sibling of its
 * user-pools directory under `dev/cloud/src`.
 */
export function presetsDirectoryBeside(userPoolsDirectoryPath: string): string {
  return path.join(path.dirname(userPoolsDirectoryPath), 'presets');
}

/**
 * The file store files of the files directory (`dev/cloud/src/files`,
 * beside the stores directory), enumerated with the rule `listStoreFiles`
 * uses. A missing directory means no file stores.
 */
export const listFileStoreFiles: (filesDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The files directory of a project: `files`, the sibling of its stores
 * directory under `dev/cloud/src`.
 */
export function filesDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'files');
}
