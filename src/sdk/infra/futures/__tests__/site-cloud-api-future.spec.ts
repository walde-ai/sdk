import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { PushCloudTasksInput } from '@/sdk/domain/interactors/cloud/push-cloud-tasks';
import { ok } from '@/std';

const capturedInputs: PushCloudTasksInput[] = [];

vi.mock('@/sdk/domain/interactors/cloud/push-cloud-tasks', () => {
  return {
    PushCloudTasks: class {
      async execute(input: PushCloudTasksInput): Promise<unknown> {
        capturedInputs.push(input);
        return ok({ created: [], updated: [], deleted: [], warnings: [], unconfiguredRequired: [], triggerSummary: [] });
      }
    },
  };
});

const { SiteCloudFuture } = await import('@/sdk/infra/futures/site-cloud-future');
const { SiteCloudTasksFuture } = await import('@/sdk/infra/futures/site-cloud-tasks-future');
const { SiteCloudApiFuture } = await import('@/sdk/infra/futures/site-cloud-api-future');
const { SiteCloudApiDirectoryFuture } = await import('@/sdk/infra/futures/site-cloud-api-directory-future');
const { SiteCloudApiFileFuture } = await import('@/sdk/infra/futures/site-cloud-api-file-future');

const TEMP_ROOTS: string[] = [];

function fakeAdmin(): any {
  return { getConfig: (): unknown => ({ backendCommunication: {}, config: {} }) };
}

function tempProject(files: Record<string, string>): { root: string; pathOf(relativePath: string): string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-cloud-future-spec-'));
  TEMP_ROOTS.push(root);
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, content, 'utf-8');
  }
  return { root, pathOf: (relativePath: string): string => path.join(root, relativePath) };
}

function handler(name: string): string {
  return `export class ${name} {}\n`;
}

afterEach(() => {
  capturedInputs.length = 0;
  while (TEMP_ROOTS.length > 0) {
    const root = TEMP_ROOTS.pop();
    if (root) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

describe('SiteCloudTasksFuture', () => {
  it('names files from the workspace that holds the sources, and passes the callbacks of the push on', async () => {
    const project = tempProject({ 'walde.json': '{}', 'dev/cloud/src/tasks/a.ts': handler('A') });
    const onUndeclaredReads = (): void => undefined;

    await new SiteCloudTasksFuture({ parent: fakeAdmin(), siteId: 'site-1' })
      .directories({
        tasks: [project.pathOf('dev/cloud/src/tasks')],
        stores: project.pathOf('dev/cloud/src/stores'),
        userPools: project.pathOf('dev/cloud/src/user-pools'),
      })
      .push({ onUndeclaredReads })
      .resolve();

    expect(capturedInputs[0].projectRootPath).toBe(fs.realpathSync(project.root));
    expect(capturedInputs[0].onUndeclaredReads).toBe(onUndeclaredReads);
  });

  it('pushes task files from both tasks/ and apis/, tagging each with its directory kind', async () => {
    const project = tempProject({
      'tasks/contact-form.ts': handler('ContactForm'),
      'tasks/index.ts': handler('Index'),
      'apis/legacy-status.ts': handler('LegacyStatus'),
      'stores/leads.ts': 'export class LeadsStore {}',
    });

    const result = await new SiteCloudFuture({ parent: fakeAdmin(), siteId: 'site-1' })
      .tasks()
      .directories({
        tasks: [project.pathOf('tasks'), project.pathOf('apis')],
        stores: project.pathOf('stores'),
        userPools: project.pathOf('user-pools'),
      })
      .push()
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(capturedInputs).toEqual([{
      siteId: 'site-1',
      taskFiles: [
        { filePath: project.pathOf('tasks/contact-form.ts'), sourceKind: 'tasks' },
        { filePath: project.pathOf('apis/legacy-status.ts'), sourceKind: 'apis' },
      ],
      storeFilePaths: [project.pathOf('stores/leads.ts')],
      userPoolFilePaths: [],
      chartFilePaths: [],
      ledgerFilePaths: [],
      fileFilePaths: [],
      feedFilePaths: [],
      storesDirectoryPath: project.pathOf('stores'),
      projectRootPath: process.cwd(),
    }]);
  });

  it('pushes one file via file(), reading its kind from its directory', async () => {
    const project = tempProject({
      'tasks/contact-form.ts': handler('ContactForm'),
      'stores/leads.ts': 'export class LeadsStore {}',
    });

    const result = await new SiteCloudTasksFuture({ parent: fakeAdmin(), siteId: 'site-1' })
      .file({ path: project.pathOf('tasks/contact-form.ts'), stores: project.pathOf('stores'), userPools: project.pathOf('user-pools') })
      .push()
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(capturedInputs).toEqual([{
      siteId: 'site-1',
      taskFiles: [{ filePath: project.pathOf('tasks/contact-form.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [project.pathOf('stores/leads.ts')],
      userPoolFilePaths: [],
      chartFilePaths: [],
      ledgerFilePaths: [],
      fileFilePaths: [],
      feedFilePaths: [],
      storesDirectoryPath: project.pathOf('stores'),
      projectRootPath: process.cwd(),
    }]);
  });

  it('refuses an empty task directory list, an empty directory entry, or an empty stores or user pools directory at the seam', () => {
    const future = new SiteCloudTasksFuture({ parent: fakeAdmin(), siteId: 'site-1' });
    expect((): unknown => future.directories({ tasks: [], stores: '/x/stores', userPools: '/x/user-pools' })).toThrow(WaldeConfigurationError);
    expect((): unknown => future.directories({ tasks: [''], stores: '/x/stores', userPools: '/x/user-pools' })).toThrow(WaldeConfigurationError);
    expect((): unknown => future.directories({ tasks: ['/x/tasks'], stores: '', userPools: '/x/user-pools' })).toThrow(WaldeConfigurationError);
    expect((): unknown => future.directories({ tasks: ['/x/tasks'], stores: '/x/stores', userPools: '' })).toThrow(WaldeConfigurationError);
    expect((): unknown => future.file({ path: '', stores: '/x/stores', userPools: '/x/user-pools' })).toThrow(WaldeConfigurationError);
    expect((): unknown => future.file({ path: '/x/tasks/a.ts', stores: '', userPools: '/x/user-pools' })).toThrow(WaldeConfigurationError);
    expect((): unknown => future.file({ path: '/x/tasks/a.ts', stores: '/x/stores', userPools: '' })).toThrow(WaldeConfigurationError);
  });
});

describe('SiteCloudApiFuture.directory', () => {
  it('takes the three directories as required parameters and tags every file as legacy apis', async () => {
    const project = tempProject({
      'apis/zeta-api.ts': handler('ZetaApi'),
      'apis/alpha-api.ts': handler('AlphaApi'),
      'apis/index.ts': handler('Index'),
      'apis/notes.txt': 'not a handler',
      'stores/leads.ts': 'export class LeadsStore {}',
      'stores/contacts.ts': 'export class ContactsStore {}',
      'stores/index.ts': 'export default {}',
      'user-pools/users.ts': 'export class UsersUserPool {}',
      'user-pools/index.ts': 'export default {}',
    });
    const apis = project.pathOf('apis');
    const stores = project.pathOf('stores');
    const userPools = project.pathOf('user-pools');

    const result = await new SiteCloudApiFuture({ parent: fakeAdmin(), siteId: 'site-1' })
      .directory({ apis, stores, userPools })
      .push()
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(capturedInputs).toEqual([{
      siteId: 'site-1',
      taskFiles: [
        { filePath: project.pathOf('apis/alpha-api.ts'), sourceKind: 'apis' },
        { filePath: project.pathOf('apis/zeta-api.ts'), sourceKind: 'apis' },
      ],
      storeFilePaths: [project.pathOf('stores/contacts.ts'), project.pathOf('stores/leads.ts')],
      userPoolFilePaths: [project.pathOf('user-pools/users.ts')],
      chartFilePaths: [],
      ledgerFilePaths: [],
      fileFilePaths: [],
      feedFilePaths: [],
      storesDirectoryPath: stores,
      projectRootPath: process.cwd(),
    }]);
  });

  it('means no stores or user pools when their directories are missing', async () => {
    const project = tempProject({ 'apis/alpha-api.ts': handler('AlphaApi') });
    const stores = project.pathOf('stores');
    const userPools = project.pathOf('user-pools');
    const result = await new SiteCloudApiFuture({ parent: fakeAdmin(), siteId: 'site-1' })
      .directory({ apis: project.pathOf('apis'), stores, userPools })
      .push()
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(capturedInputs[0]).toEqual({
      siteId: 'site-1',
      taskFiles: [{ filePath: project.pathOf('apis/alpha-api.ts'), sourceKind: 'apis' }],
      storeFilePaths: [],
      userPoolFilePaths: [],
      chartFilePaths: [],
      ledgerFilePaths: [],
      fileFilePaths: [],
      feedFilePaths: [],
      storesDirectoryPath: stores,
      projectRootPath: process.cwd(),
    });
  });

  it('means no handlers when the apis directory is missing, so a project of stores alone still pushes', async () => {
    const project = tempProject({ 'stores/leads.ts': 'export class LeadsStore {}' });
    const result = await new SiteCloudApiFuture({ parent: fakeAdmin(), siteId: 'site-1' })
      .directory({ apis: project.pathOf('apis'), stores: project.pathOf('stores'), userPools: project.pathOf('user-pools') })
      .push()
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(capturedInputs[0]).toEqual({
      siteId: 'site-1',
      taskFiles: [],
      storeFilePaths: [project.pathOf('stores/leads.ts')],
      userPoolFilePaths: [],
      chartFilePaths: [],
      ledgerFilePaths: [],
      fileFilePaths: [],
      feedFilePaths: [],
      storesDirectoryPath: project.pathOf('stores'),
      projectRootPath: process.cwd(),
    });
  });

  it('still refuses an apis path that exists but is not a directory', async () => {
    const project = tempProject({ 'apis': 'a file' });
    await expect(new SiteCloudApiFuture({ parent: fakeAdmin(), siteId: 'site-1' })
      .directory({ apis: project.pathOf('apis'), stores: project.pathOf('stores'), userPools: project.pathOf('user-pools') })
      .push()
      .resolve()).rejects.toThrow(WaldeConfigurationError);
  });

  it('refuses an empty apis, stores or userPools parameter at the seam', () => {
    const future = new SiteCloudApiFuture({ parent: fakeAdmin(), siteId: 'site-1' });
    expect((): unknown => future.directory({ apis: '', stores: '/x/stores', userPools: '/x/user-pools' })).toThrow(WaldeConfigurationError);
    expect((): unknown => future.directory({ apis: '/x/apis', stores: '', userPools: '/x/user-pools' })).toThrow(WaldeConfigurationError);
    expect((): unknown => future.directory({ apis: '/x/apis', stores: '/x/stores', userPools: '' })).toThrow(WaldeConfigurationError);
  });
});

describe('SiteCloudApiFuture.file', () => {
  it('takes the single handler beside the stores and userPools directories', async () => {
    const project = tempProject({
      'apis/contact-form.ts': handler('ContactForm'),
      'stores/leads.ts': 'export class LeadsStore {}',
      'user-pools/users.ts': 'export class UsersUserPool {}',
    });
    const result = await new SiteCloudApiFuture({ parent: fakeAdmin(), siteId: 'site-1' })
      .file({ path: project.pathOf('apis/contact-form.ts'), stores: project.pathOf('stores'), userPools: project.pathOf('user-pools') })
      .push()
      .resolve();

    expect(result.isOk()).toBe(true);
    expect(capturedInputs).toEqual([{
      siteId: 'site-1',
      taskFiles: [{ filePath: project.pathOf('apis/contact-form.ts'), sourceKind: 'apis' }],
      storeFilePaths: [project.pathOf('stores/leads.ts')],
      userPoolFilePaths: [project.pathOf('user-pools/users.ts')],
      chartFilePaths: [],
      ledgerFilePaths: [],
      fileFilePaths: [],
      feedFilePaths: [],
      storesDirectoryPath: project.pathOf('stores'),
      projectRootPath: process.cwd(),
    }]);
  });

  it('refuses an empty path, stores or userPools parameter at the seam', () => {
    const future = new SiteCloudApiFuture({ parent: fakeAdmin(), siteId: 'site-1' });
    expect((): unknown => future.file({ path: '', stores: '/x/stores', userPools: '/x/user-pools' })).toThrow(WaldeConfigurationError);
    expect((): unknown => future.file({ path: '/x/apis/a.ts', stores: '', userPools: '/x/user-pools' })).toThrow(WaldeConfigurationError);
    expect((): unknown => future.file({ path: '/x/apis/a.ts', stores: '/x/stores', userPools: '' })).toThrow(WaldeConfigurationError);
  });
});

describe('the two navigation futures', () => {
  it('resolve to themselves and expose their directory through push', () => {
    const parent = fakeAdmin();
    const directory = new SiteCloudApiDirectoryFuture({ parent, siteId: 'site-1', directoryPath: '/x/apis', storesDirectoryPath: '/x/stores', userPoolsDirectoryPath: '/x/user-pools' });
    const file = new SiteCloudApiFileFuture({ parent, siteId: 'site-1', filePath: '/x/apis/a.ts', storesDirectoryPath: '/x/stores', userPoolsDirectoryPath: '/x/user-pools' });
    expect(directory.push()).toBeDefined();
    expect(file.push()).toBeDefined();
  });
});
