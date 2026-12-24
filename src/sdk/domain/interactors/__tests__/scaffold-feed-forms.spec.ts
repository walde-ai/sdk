import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';

import * as ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FeedDefinitionReader } from '@/sdk/domain/entities/feed-definition-reader';
import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { ScaffoldFeed } from '../workspace/scaffold-feed';
import { ScaffoldUserPool } from '../workspace/scaffold-user-pool';

const SDK_ROOT = path.resolve(__dirname, '../../../../..');
const SDK_ENTRY = path.join(SDK_ROOT, 'src/browser.ts');
const ZOD_ENTRY = createRequire(import.meta.url).resolve('zod');

const FORMS = [
  { name: 'OrderStatus', audience: { kind: 'pool', name: 'customers' }, params: ['orderId', 'region'], expected: { parameters: true, check: 'method' } },
  { name: 'TeamNews', audience: { kind: 'pool', name: 'customers' }, params: [], expected: { parameters: false, check: 'none' } },
  { name: 'LivePrices', audience: { kind: 'public' }, params: ['symbol'], expected: { parameters: true, check: 'none' } },
  { name: 'Announcements', audience: { kind: 'public' }, params: [], expected: { parameters: false, check: 'none' } },
] as const;

/**
 * Every form `ScaffoldFeed` writes, against this package's own sources: it
 * compiles under the rules of the scaffolded UI project, which refuses what
 * is unused, and the push reads it.
 */
describe('the forms of a scaffolded feed', () => {
  let targetPath: string;
  const files: string[] = [];

  beforeAll(async () => {
    targetPath = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-feed-forms-'));
    const repo = new FileSystemScaffoldingRepo();
    (await new ScaffoldUserPool(repo).execute({ name: 'Customers', targetPath, default: true })).unwrap();
    for (const { name, audience, params } of FORMS) {
      const { fileName } = (await new ScaffoldFeed(repo).execute({ name, audience, params, targetPath })).unwrap();
      files.push(path.join(targetPath, fileName));
    }
  });

  afterAll(() => {
    fs.rmSync(targetPath, { recursive: true, force: true });
  });

  it('compiles with nothing unused', () => {
    const config = ts.readConfigFile(path.join(SDK_ROOT, 'tsconfig.json'), ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, SDK_ROOT);
    const program = ts.createProgram(files, {
      ...parsed.options,
      noEmit: true,
      incremental: false,
      rootDir: undefined,
      strict: true,
      noUnusedLocals: true,
      noUnusedParameters: true,
      baseUrl: SDK_ROOT,
      paths: { ...parsed.options.paths, '@walde.ai/sdk': [SDK_ENTRY], zod: [path.dirname(ZOD_ENTRY)] },
    });
    const messages = files.flatMap((file) => {
      const source = program.getSourceFile(file);
      return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)]
        .map((diagnostic) => `${path.basename(file)}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`);
    });
    expect(files).toHaveLength(4);
    expect(messages).toEqual([]);
  }, 60_000);

  it.each(FORMS)('$name is read by the push', async ({ name, expected }) => {
    const file = files[FORMS.findIndex((form) => form.name === name)];
    for (const source of [file, path.join(targetPath, 'dev/cloud/src/user-pools/customers.ts')]) {
      fs.writeFileSync(source, fs.readFileSync(source, 'utf8').replace("'@walde.ai/sdk'", `'${SDK_ENTRY}'`).replace("'zod'", `'${ZOD_ENTRY}'`));
    }
    const definition = new FeedDefinitionReader().fromModule((await import(file)) as object, file);

    expect({ parameters: definition.parameters, check: definition.check }).toEqual(expected);
    expect(definition.readMessage({}).isOk()).toBe(true);
  }, 60_000);
});
