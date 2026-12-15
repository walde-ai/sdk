import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { ScaffoldApi } from '../workspace/scaffold-api';

const TEMP_DIRS: string[] = [];

afterEach(() => {
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('ScaffoldApi', () => {
  it('writes the handler template with the authenticated-by-default comment line above the named export class', async () => {
    const targetPath = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-api-'));
    TEMP_DIRS.push(targetPath);

    const scaffolder = new ScaffoldApi(new FileSystemScaffoldingRepo());
    const result = await scaffolder.execute({ name: 'GetCart', targetPath });

    expect(result.isOk()).toBe(true);
    const handlerPath = path.join(targetPath, 'dev/cloud/src/tasks/get-cart.ts');
    const content = fs.readFileSync(handlerPath, 'utf8');
    expect(content).toContain(
      '// Requires a signed-in user of the default pool once the project declares a user pool; declare `readonly auth = WaldeAuth.public();` to open it.\nexport class GetCart extends WaldeApi<GetCartInput, GetCartOutput> {',
    );
  });
});
