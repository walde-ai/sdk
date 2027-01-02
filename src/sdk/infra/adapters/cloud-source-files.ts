import { type Dirent, promises as fs } from 'fs';
import path from 'path';

import { isWorkflowVersionsFile } from '@/sdk/domain/entities/workflow/workflow-versions-file';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudSkillFolder, CloudTaskSourceFile, TaskSourceKind } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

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
 * The tool files of the tools directory (`dev/cloud/src/tools`, beside the
 * stores directory), enumerated with the rule `listStoreFiles` uses. A
 * missing directory means no tools.
 */
export const listToolFiles: (toolsDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The tools directory of a project: `tools`, the sibling of its stores
 * directory under `dev/cloud/src`.
 */
export function toolsDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'tools');
}

/**
 * The skill files of the skills directory (`dev/cloud/src/skills`, beside
 * the stores directory), enumerated with the rule `listStoreFiles` uses. A
 * missing directory means no skills.
 */
export const listSkillFiles: (skillsDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The folders of the skills directory with every file inside, sorted, so a
 * folder without a class and a file no skill reads can be reported.
 * `node_modules` and names that start with a dot are ignored.
 */
export async function listSkillFolders(skillsDirectoryPath: string): Promise<CloudSkillFolder[]> {
  const entries = await listVisibleEntries(skillsDirectoryPath);
  const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(skillsDirectoryPath, entry.name)).sort();
  return await Promise.all(folders.map(async (folder) => ({ path: folder, filePaths: (await listFilesUnder(folder)).sort() })));
}

async function listVisibleEntries(directoryPath: string): Promise<Dirent[]> {
  try {
    const entries = await fs.readdir(directoryPath, { withFileTypes: true });
    return entries.filter((entry) => entry.name !== 'node_modules' && !entry.name.startsWith('.'));
  } catch (error) {
    if (isMissing(error)) {
      return [];
    }
    throw error;
  }
}

async function listFilesUnder(directoryPath: string): Promise<string[]> {
  const entries = await listVisibleEntries(directoryPath);
  const nested = await Promise.all(entries.map(async (entry) => {
    const entryPath = path.join(directoryPath, entry.name);
    return entry.isDirectory() ? await listFilesUnder(entryPath) : [entryPath];
  }));
  return nested.flat();
}

/**
 * The skills directory of a project: `skills`, the sibling of its stores
 * directory under `dev/cloud/src`.
 */
export function skillsDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'skills');
}

/**
 * The connector files of the connectors directory (`dev/cloud/src/connectors`,
 * beside the stores directory), enumerated with the rule `listStoreFiles`
 * uses. A missing directory means no connectors.
 */
export const listConnectorFiles: (connectorsDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The connectors directory of a project: `connectors`, the sibling of its
 * stores directory under `dev/cloud/src`.
 */
export function connectorsDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'connectors');
}

/**
 * The workflow files of the workflows directory (`dev/cloud/src/workflows`,
 * beside the stores directory), enumerated with the rule `listStoreFiles`
 * uses, without the versions files. A missing directory means no workflows.
 */
export async function listWorkflowFiles(workflowsDirectoryPath: string): Promise<string[]> {
  return (await listUserPoolFiles(workflowsDirectoryPath)).filter((filePath) => !isWorkflowVersionsFile(filePath));
}

/** The versions files of the workflows directory, which hold the version classes of the workflow beside them. */
export async function listWorkflowVersionsFiles(workflowsDirectoryPath: string): Promise<string[]> {
  return (await listUserPoolFiles(workflowsDirectoryPath)).filter(isWorkflowVersionsFile);
}

/**
 * The workflows directory of a project: `workflows`, the sibling of its
 * stores directory under `dev/cloud/src`.
 */
export function workflowsDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'workflows');
}

/**
 * The files of the cases directory (`dev/cloud/src/cases`, beside the stores
 * directory), enumerated with the rule `listStoreFiles` uses. The reader
 * refuses any that is not `categories.ts`. A missing directory means no
 * case categories.
 */
export const listCaseCategoriesFiles: (casesDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The cases directory of a project: `cases`, the sibling of its stores
 * directory under `dev/cloud/src`.
 */
export function casesDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'cases');
}

/**
 * The WhatsApp template files of the templates directory
 * (`dev/cloud/src/templates`, beside the stores directory), enumerated with
 * the rule `listStoreFiles` uses. A missing directory means no templates.
 */
export const listWhatsAppTemplateFiles: (templatesDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The templates directory of a project: `templates`, the sibling of its
 * stores directory under `dev/cloud/src`.
 */
export function templatesDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'templates');
}

/**
 * The files directory of a project: `files`, the sibling of its stores
 * directory under `dev/cloud/src`.
 */
export function filesDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'files');
}

/**
 * The feed files of the feeds directory (`dev/cloud/src/feeds`, beside the
 * stores directory), enumerated with the rule `listStoreFiles` uses. A
 * missing directory means no feeds.
 */
export const listFeedFiles: (feedsDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The feeds directory of a project: `feeds`, the sibling of its stores
 * directory under `dev/cloud/src`.
 */
export function feedsDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'feeds');
}

/**
 * The files of the agents directory (`dev/cloud/src/agents`, beside the
 * stores directory), agents and profiles, enumerated with the rule
 * `listStoreFiles` uses. A missing directory means no agents.
 */
export const listAgentFiles: (agentsDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The files of the steps directory (`dev/cloud/src/steps`, beside the stores
 * directory), enumerated with the rule `listStoreFiles` uses. A missing
 * directory means no steps.
 */
export const listStepFiles: (stepsDirectoryPath: string) => Promise<string[]> = listUserPoolFiles;

/**
 * The steps directory of a project: `steps`, the sibling of its stores
 * directory under `dev/cloud/src`.
 */
export function stepsDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'steps');
}

/**
 * The agents directory of a project: `agents`, the sibling of its stores
 * directory under `dev/cloud/src`.
 */
export function agentsDirectoryBeside(storesDirectoryPath: string): string {
  return path.join(path.dirname(storesDirectoryPath), 'agents');
}
