import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { ScaffoldTool } from '../workspace/scaffold-tool';

describe('ScaffoldTool', () => {
  let root: string;
  let interactor: ScaffoldTool;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-tool-'));
    interactor = new ScaffoldTool(new FileSystemScaffoldingRepo());
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('writes the tool file and adds zod to the cloud package', async () => {
    fs.mkdirSync(path.join(root, 'dev/cloud'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dev/cloud/package.json'), JSON.stringify({ name: 'cloud' }));
    const result = await interactor.execute({ name: 'GetOrder', targetPath: root });
    expect(result.unwrap()).toEqual({ fileName: 'dev/cloud/src/tools/get-order.ts', className: 'GetOrder', toolName: 'get_order' });
    const source = fs.readFileSync(path.join(root, 'dev/cloud/src/tools/get-order.ts'), 'utf8');
    expect(source).toContain('export class GetOrder extends WaldeTool<GetOrderInput, GetOrderOutput> {');
    expect(JSON.parse(fs.readFileSync(path.join(root, 'dev/cloud/package.json'), 'utf8'))).toMatchObject({ dependencies: { zod: '^4' } });
  });

  it('refuses an existing file and leaves it as it is', async () => {
    const file = path.join(root, 'dev/cloud/src/tools/get-order.ts');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'mine');
    expect((await interactor.execute({ name: 'GetOrder', targetPath: root })).unwrapErr()).toBe('dev/cloud/src/tools/get-order.ts already exists.');
    expect(fs.readFileSync(file, 'utf8')).toBe('mine');
  });

  it.each(['getOrder', 'get-order', '', `A${'a'.repeat(60)}`])('refuses the name "%s"', async (name) => {
    expect((await interactor.execute({ name, targetPath: root })).unwrapErr()).toMatch(/^walde tool create requires --name/);
  });

  it('refuses a name the push would refuse', async () => {
    expect((await interactor.execute({ name: 'CaseClose', targetPath: root })).unwrapErr()).toMatch(/The tool name "case_close" is reserved\./);
  });
});
