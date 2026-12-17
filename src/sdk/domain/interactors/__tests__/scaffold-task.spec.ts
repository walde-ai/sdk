import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { MakeWaldeWorkspace } from '@/sdk/make-walde-workspace';
import { ScaffoldApi } from '../workspace/scaffold-api';
import { ScaffoldProjectWorkspace } from '../workspace/scaffold-project-workspace';
import { ScaffoldTask } from '../workspace/scaffold-task';

/**
 * `ScaffoldTask` scaffolds one task and its contracts under `dev/cloud/src/`,
 * keeps the typeRoots registry and the task directory's barrel in sync, and
 * ensures `zod` in `dev/cloud/package.json`. `ScaffoldApi` delegates to it
 * while choosing the directory by what the workspace already holds.
 */

let workspaceDir: string;

function read(relativePath: string): string {
  return fs.readFileSync(path.join(workspaceDir, relativePath), 'utf8');
}

function exists(relativePath: string): boolean {
  return fs.existsSync(path.join(workspaceDir, relativePath));
}

describe('ScaffoldTask and ScaffoldApi', () => {
  let repo: FileSystemScaffoldingRepo;

  beforeEach(() => {
    workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-task-'));
    repo = new FileSystemScaffoldingRepo();
  });

  afterEach(() => {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
  });

  it('scaffolds an API task into dev/cloud/src/tasks/, its contracts, the barrel, the registry and zod', async () => {
    fs.mkdirSync(path.join(workspaceDir, 'dev/cloud'), { recursive: true });
    fs.writeFileSync(
      path.join(workspaceDir, 'dev/cloud/package.json'),
      JSON.stringify({ name: 'cloud', dependencies: { '@walde.ai/sdk': 'latest' } }, null, 2),
      'utf8',
    );

    const result = await new ScaffoldTask(repo).execute({ name: 'ContactForm', kind: 'api', targetPath: workspaceDir });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual({ kebab: 'contact-form', className: 'ContactForm', camel: 'contactForm', directory: 'tasks' });
    expect(read('dev/cloud/src/tasks/contact-form.ts')).toContain('export class ContactForm extends WaldeApi<ContactFormInput, ContactFormOutput>');
    expect(read('dev/cloud/src/contracts/contact-form.ts')).toContain('export const ContactFormInputSchema = z.strictObject({});');
    expect(read('dev/cloud/src/tasks/index.ts')).toContain("export { ContactForm } from './contact-form';");
    expect(read('dev/ui/types/walde-cloud-api/index.d.ts')).toContain('contactForm: { input: ContactFormInput; output: ContactFormOutput };');
    expect(JSON.parse(read('dev/cloud/package.json')).dependencies.zod).toBe('^4');
  });

  it('keeps the registry well-formed across several tasks, one entry per line and one import per task', async () => {
    const interactor = new ScaffoldTask(repo);
    await interactor.execute({ name: 'ContactForm', kind: 'api', targetPath: workspaceDir });
    await interactor.execute({ name: 'GreetApi', kind: 'api', targetPath: workspaceDir });
    await interactor.execute({ name: 'StatusApi', kind: 'api', targetPath: workspaceDir });

    const registry = read('dev/ui/types/walde-cloud-api/index.d.ts');
    expect(registry.replace(/^\/\/ Auto-managed by Walde\..*$/m, '<header>')).toBe(
      [
        '<header>',
        "import type {} from '@walde.ai/sdk';",
        "import type { ContactFormInput, ContactFormOutput } from '../../cloud/src/contracts/contact-form';",
        "import type { GreetApiInput, GreetApiOutput } from '../../cloud/src/contracts/greet-api';",
        "import type { StatusApiInput, StatusApiOutput } from '../../cloud/src/contracts/status-api';",
        '',
        "declare module '@walde.ai/sdk' {",
        '  interface WaldeApiRegistry {',
        '    contactForm: { input: ContactFormInput; output: ContactFormOutput };',
        '    greetApi: { input: GreetApiInput; output: GreetApiOutput };',
        '    statusApi: { input: StatusApiInput; output: StatusApiOutput };',
        '  }',
        '}',
        '',
      ].join('\n'),
    );
    expect(read('dev/cloud/src/tasks/index.ts').replace(/^\/\/ Auto-managed by Walde\..*$/m, '<header>')).toBe(
      [
        '<header>',
        "export { ContactForm } from './contact-form';",
        "export { GreetApi } from './greet-api';",
        "export { StatusApi } from './status-api';",
        '',
      ].join('\n'),
    );
  });

  it('refuses a kind the platform cannot scaffold today, before touching the disk', async () => {
    const result = await new ScaffoldTask(repo).execute({ name: 'DailyDigest', kind: 'task', targetPath: workspaceDir });

    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toContain('--kind');
    expect(result.unwrapErr()).toContain('api');
    expect(exists('dev')).toBe(false);
  });

  it('refuses a name that is not a PascalCase task name, before touching the disk', async () => {
    for (const name of ['contact-form', 'contact_form', '', 'Contact Form', '2026Form', 'A'.repeat(61)]) {
      const result = await new ScaffoldTask(repo).execute({ name, kind: 'api', targetPath: workspaceDir });
      expect(result.isErr(), JSON.stringify(name)).toBe(true);
      expect(result.unwrapErr(), JSON.stringify(name)).toMatch(/--name/);
    }
    expect(exists('dev')).toBe(false);
  });

  it('refuses an API task whose route API Gateway reserves (Ping, Sping), explaining why, before touching the disk (#1763)', async () => {
    for (const name of ['Ping', 'Sping']) {
      const result = await new ScaffoldTask(repo).execute({ name, kind: 'api', targetPath: workspaceDir });
      expect(result.isErr(), name).toBe(true);
      expect(result.unwrapErr(), name).toContain(`"${name.toLowerCase()}" is reserved`);
      expect(result.unwrapErr(), name).toContain('health check');
    }
    expect(exists('dev')).toBe(false);

    // A name that merely contains a reserved one is a different route.
    const allowed = await new ScaffoldTask(repo).execute({ name: 'PingStatus', kind: 'api', targetPath: workspaceDir });
    expect(allowed.isOk()).toBe(true);
  });

  it('refuses a name that already exists in WaldeApiRegistry or as a file in either directory', async () => {
    await new ScaffoldTask(repo).execute({ name: 'ContactForm', kind: 'api', targetPath: workspaceDir });

    const duplicate = await new ScaffoldTask(repo).execute({ name: 'ContactForm', kind: 'api', targetPath: workspaceDir });
    expect(duplicate.isErr()).toBe(true);
    expect(duplicate.unwrapErr()).toContain('contactForm');

    // A file that already lives in the legacy directory, with no registry entry: still refused, naming the file.
    fs.mkdirSync(path.join(workspaceDir, 'dev/cloud/src/apis'), { recursive: true });
    fs.writeFileSync(path.join(workspaceDir, 'dev/cloud/src/apis/legacy-only.ts'), 'export class LegacyOnly {}\n', 'utf8');
    const collides = await new ScaffoldTask(repo).execute({ name: 'LegacyOnly', kind: 'api', targetPath: workspaceDir });
    expect(collides.isErr()).toBe(true);
    expect(collides.unwrapErr()).toContain('dev/cloud/src/apis/legacy-only.ts');
  });

  it('ScaffoldApi writes into apis/ when apis/ exists and tasks/ does not, and into tasks/ otherwise', async () => {
    // A fresh workspace: no apis/ directory, so tasks/ is chosen.
    const fresh = await new ScaffoldApi(repo).execute({ name: 'GreetApi', targetPath: workspaceDir });
    expect(fresh.isOk()).toBe(true);
    expect(fresh.unwrap().directory).toBe('tasks');
    expect(exists('dev/cloud/src/tasks/greet-api.ts')).toBe(true);

    // A legacy workspace: apis/ exists and tasks/ does not, so apis/ is kept.
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-legacy-'));
    try {
      fs.mkdirSync(path.join(legacyDir, 'dev/cloud/src/apis'), { recursive: true });
      const legacy = await new ScaffoldApi(repo).execute({ name: 'StatusApi', targetPath: legacyDir });
      expect(legacy.isOk()).toBe(true);
      expect(legacy.unwrap().directory).toBe('apis');
      expect(fs.existsSync(path.join(legacyDir, 'dev/cloud/src/apis/status-api.ts'))).toBe(true);
      expect(fs.existsSync(path.join(legacyDir, 'dev/cloud/src/tasks'))).toBe(false);
    } finally {
      fs.rmSync(legacyDir, { recursive: true, force: true });
    }
  });

  it('ScaffoldProjectWorkspace creates dev/cloud/src/tasks/ with its barrel, never dev/cloud/src/apis/', async () => {
    const result = await new ScaffoldProjectWorkspace(repo).execute({ targetPath: workspaceDir });

    expect(result.isOk()).toBe(true);
    expect(exists('dev/cloud/src/tasks/index.ts')).toBe(true);
    expect(exists('dev/ui/types/walde-cloud-api/index.d.ts')).toBe(true);
    expect(exists('dev/cloud/src/apis')).toBe(false);
  });

  it('MakeWaldeWorkspace().task(...).scaffold().resolve() runs the same scaffold, and resolving the navigation future refuses', async () => {
    const nav = await MakeWaldeWorkspace().task({ name: 'StatusApi', kind: 'api', targetPath: workspaceDir }).resolve();
    expect(nav.isErr()).toBe(true);

    const created = await MakeWaldeWorkspace().task({ name: 'StatusApi', kind: 'api', targetPath: workspaceDir }).scaffold().resolve();
    expect(created.isOk()).toBe(true);
    expect(exists('dev/cloud/src/tasks/status-api.ts')).toBe(true);
  });
});
