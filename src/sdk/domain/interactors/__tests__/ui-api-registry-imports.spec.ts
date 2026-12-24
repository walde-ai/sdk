import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { writeUserPoolRegistries } from '../workspace/render-user-pool-registries';
import { writeFeedsRegistries } from '../workspace/render-feeds-registries';
import { ScaffoldFiles } from '../workspace/scaffold-files';
import { ScaffoldProjectWorkspace } from '../workspace/scaffold-project-workspace';
import { ScaffoldTask } from '../workspace/scaffold-task';
import { ScaffoldUserPool } from '../workspace/scaffold-user-pool';
import {
  UI_API_REGISTRY_RELATIVE_PATH,
  UI_REGISTRY_CLOUD_IMPORT_PREFIX,
  repairUiRegistryCloudImports,
} from '../workspace/ui-api-registry-paths';

/**
 * Every import of `dev/ui/types/walde-cloud-api/index.d.ts` must resolve
 * against the workspace: one that does not types its names as `any`,
 * silently, under the UI's skipLibCheck (issue #1879). The test builds the
 * standard layout in a temporary workspace, lets every renderer write its
 * part of the registry, and resolves each relative import from the file's
 * own directory.
 */

let workspaceDir: string;

const RESOLVED_EXTENSIONS = ['.ts', '.d.ts', '/index.ts', '/index.d.ts'];

/** The module specifiers of every `import ... from '<specifier>'` in the content. */
function importSpecifiers(content: string): string[] {
  return [...content.matchAll(/^import\s[^;]*?\sfrom\s+'([^']+)';/gm)].map((match) => match[1]);
}

/** The relative imports of the registry that resolve to no file of the workspace. */
function unresolvedImports(registryContent: string): string[] {
  const registryDir = path.dirname(path.join(workspaceDir, UI_API_REGISTRY_RELATIVE_PATH));
  return importSpecifiers(registryContent)
    .filter((specifier) => specifier.startsWith('.'))
    .filter((specifier) => {
      const base = path.resolve(registryDir, specifier);
      return !RESOLVED_EXTENSIONS.some((extension) => fs.existsSync(`${base}${extension}`));
    });
}

function readRegistry(): string {
  return fs.readFileSync(path.join(workspaceDir, UI_API_REGISTRY_RELATIVE_PATH), 'utf8');
}

describe('the UI API registry imports', () => {
  let repo: FileSystemScaffoldingRepo;

  beforeEach(() => {
    workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-ui-registry-imports-'));
    repo = new FileSystemScaffoldingRepo();
  });

  afterEach(() => {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  it('derives the prefix from the registry and cloud source locations', () => {
    expect(UI_REGISTRY_CLOUD_IMPORT_PREFIX).toBe('../../../cloud/src');
  });

  it('resolve against the workspace for tasks, user pools, preset APIs, file stores and feeds', async () => {
    expect((await new ScaffoldProjectWorkspace(repo).execute({ targetPath: workspaceDir })).isOk()).toBe(true);
    expect((await new ScaffoldTask(repo).execute({ name: 'ContactForm', kind: 'api', targetPath: workspaceDir })).isOk()).toBe(true);
    expect((await new ScaffoldUserPool(repo).execute({ name: 'Users', targetPath: workspaceDir, default: true })).isOk()).toBe(true);
    expect((await new ScaffoldFiles(repo).execute({ name: 'Avatars', targetPath: workspaceDir, access: 'public', accept: ['image/png'] })).isOk()).toBe(true);

    const feedFile = path.join(workspaceDir, 'dev/cloud/src/feeds/announcements.ts');
    fs.mkdirSync(path.dirname(feedFile), { recursive: true });
    fs.writeFileSync(feedFile, 'export class Announcements {}\n', 'utf8');
    await writeFeedsRegistries({ scaffoldingRepo: repo, targetPath: workspaceDir, feeds: [{ name: 'announcements', className: 'Announcements' }] });

    // A preset's pool and APIs, as `walde dev` and the push render them
    // from the descriptor; the preset file itself is what they import.
    const presetFile = path.join(workspaceDir, 'dev/cloud/src/presets/auth.ts');
    fs.mkdirSync(path.dirname(presetFile), { recursive: true });
    fs.writeFileSync(presetFile, 'export class Auth {}\n', 'utf8');
    await writeUserPoolRegistries({
      scaffoldingRepo: repo,
      targetPath: workspaceDir,
      pools: [
        { name: 'users', className: 'UsersUserPool' },
        { name: 'auth-users', className: 'AuthUsersUserPool', preset: { preset: 'auth', exportName: 'Auth', auth: true, index: 0 } },
      ],
      defaultPool: 'users',
      presetApis: [{ name: 'auth-me', preset: 'auth', exportName: 'Auth', key: 'me' }],
    });

    const registry = readRegistry();
    const relative = importSpecifiers(registry).filter((specifier) => specifier.startsWith('.'));
    expect(relative).toEqual(expect.arrayContaining([
      '../../../cloud/src/contracts/contact-form',
      '../../../cloud/src/user-pools/users',
      '../../../cloud/src/presets/auth',
      '../../../cloud/src/files/avatars',
      '../../../cloud/src/feeds/announcements',
    ]));
    expect(unresolvedImports(registry)).toEqual([]);
  });

  it('repairs the imports an earlier release wrote with the prefix that does not resolve', async () => {
    expect((await new ScaffoldProjectWorkspace(repo).execute({ targetPath: workspaceDir })).isOk()).toBe(true);
    expect((await new ScaffoldTask(repo).execute({ name: 'ContactForm', kind: 'api', targetPath: workspaceDir })).isOk()).toBe(true);
    expect((await new ScaffoldUserPool(repo).execute({ name: 'Users', targetPath: workspaceDir, default: true })).isOk()).toBe(true);
    const registryPath = path.join(workspaceDir, UI_API_REGISTRY_RELATIVE_PATH);
    const legacy = readRegistry().replaceAll("from '../../../cloud/src/", "from '../../cloud/src/");
    fs.writeFileSync(registryPath, legacy, 'utf8');
    expect(unresolvedImports(readRegistry())).toHaveLength(2);

    // The next sync, as `walde dev` runs it, repairs the task import it does not render too.
    await writeUserPoolRegistries({
      scaffoldingRepo: repo,
      targetPath: workspaceDir,
      pools: [{ name: 'users', className: 'UsersUserPool' }],
      defaultPool: 'users',
    });

    const repaired = readRegistry();
    expect(unresolvedImports(repaired)).toEqual([]);
    expect(repaired.match(/contracts\/contact-form'/g)).toHaveLength(1);
  });

  it('leaves imports that already resolve, and other modules, untouched', () => {
    const content = [
      "import type {} from '@walde.ai/sdk';",
      "import type { A } from '../../../cloud/src/contracts/a';",
      "import type { B } from '../../cloud/src/contracts/b';",
    ].join('\n');
    expect(repairUiRegistryCloudImports(content)).toBe([
      "import type {} from '@walde.ai/sdk';",
      "import type { A } from '../../../cloud/src/contracts/a';",
      "import type { B } from '../../../cloud/src/contracts/b';",
    ].join('\n'));
  });
});
