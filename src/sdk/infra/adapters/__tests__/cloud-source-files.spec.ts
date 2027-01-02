import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { casesDirectoryBeside, listCaseCategoriesFiles, listWhatsAppTemplateFiles, listWorkflowFiles, listWorkflowVersionsFiles, templatesDirectoryBeside, workflowsDirectoryBeside } from '../cloud-source-files';

describe('the workflow files of a project', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-cloud-source-files-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('are the .ts files of workflows, beside stores, without index.ts and subdirectories', async () => {
    const directory = workflowsDirectoryBeside(path.join(root, 'stores'));
    fs.mkdirSync(path.join(directory, 'shared'), { recursive: true });
    for (const file of ['refund.ts', 'order.ts', 'order.versions.ts', 'index.ts', 'notes.md', 'shared/state.ts']) {
      fs.writeFileSync(path.join(directory, file), '', 'utf-8');
    }

    expect(directory).toBe(path.join(root, 'workflows'));
    expect(await listWorkflowFiles(directory)).toEqual([path.join(directory, 'order.ts'), path.join(directory, 'refund.ts')]);
    expect(await listWorkflowVersionsFiles(directory)).toEqual([path.join(directory, 'order.versions.ts')]);
  });

  it('are none when the directory is missing', async () => {
    expect(await listWorkflowFiles(path.join(root, 'workflows'))).toEqual([]);
    expect(await listWorkflowVersionsFiles(path.join(root, 'workflows'))).toEqual([]);
  });
});

describe('the case categories files of a project', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-cloud-source-files-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('are every .ts file of cases, beside stores, without index.ts, so that a misspelled name can be refused', async () => {
    const directory = casesDirectoryBeside(path.join(root, 'stores'));
    fs.mkdirSync(directory, { recursive: true });
    for (const file of ['category.ts', 'categories.ts', 'index.ts', 'notes.md']) {
      fs.writeFileSync(path.join(directory, file), '', 'utf-8');
    }

    expect(directory).toBe(path.join(root, 'cases'));
    expect(await listCaseCategoriesFiles(directory)).toEqual([path.join(directory, 'categories.ts'), path.join(directory, 'category.ts')]);
  });

  it('are none when the directory is missing', async () => {
    expect(await listCaseCategoriesFiles(path.join(root, 'cases'))).toEqual([]);
  });
});

describe('the WhatsApp template files of a project', () => {
  it('are the .ts files of templates, beside stores, without index.ts, and none without the directory', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-cloud-source-files-'));
    const directory = templatesDirectoryBeside(path.join(root, 'stores'));
    try {
      expect(directory).toBe(path.join(root, 'templates'));
      expect(await listWhatsAppTemplateFiles(directory)).toEqual([]);
      fs.mkdirSync(directory);
      for (const file of ['order-ready.ts', 'booking.ts', 'index.ts', 'notes.md']) {
        fs.writeFileSync(path.join(directory, file), '', 'utf-8');
      }
      expect(await listWhatsAppTemplateFiles(directory)).toEqual([path.join(directory, 'booking.ts'), path.join(directory, 'order-ready.ts')]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
