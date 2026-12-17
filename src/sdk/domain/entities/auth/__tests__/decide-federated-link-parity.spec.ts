import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { type FederatedLinkInput, decideFederatedLink } from '../decide-federated-link';

type DecideFederatedLink = (input: FederatedLinkInput) => unknown;

const API_SOURCE_PATH = path.resolve(
  __dirname,
  '../../../../../../../api/src/domain/entities/user-pool/decide-federated-link.ts',
);

/**
 * The API owns the link decision the deployed trigger runs; the SDK keeps a
 * copy for the local consent page because neither package may import the
 * other. Like the `storeTableName` parity test, this one transpiles the API's
 * module from source, evaluates it in isolation, and asks both functions the
 * same questions, so a drift between the copies fails here.
 */
function loadApiDecideFederatedLink(): DecideFederatedLink {
  const source = fs.readFileSync(API_SOURCE_PATH, 'utf-8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const module = { exports: {} as Record<string, unknown> };
  new Function('module', 'exports', outputText)(module, module.exports);
  const loaded = module.exports.decideFederatedLink;
  if (typeof loaded !== 'function') {
    throw new Error(`The API source at ${API_SOURCE_PATH} no longer exports decideFederatedLink`);
  }
  return loaded as DecideFederatedLink;
}

const CASES: readonly FederatedLinkInput[] = [
  { emailVerified: 'true', email: 'ada@gmail.com', name: 'Ada', nativeUser: null },
  { emailVerified: true, email: 'Ada.Lovelace@Example.COM', name: undefined, nativeUser: null },
  { emailVerified: 'false', email: 'ada@gmail.com', name: 'Ada', nativeUser: null },
  { emailVerified: undefined, email: 'ada@gmail.com', name: 'Ada', nativeUser: null },
  { emailVerified: 'TRUE', email: 'ada@gmail.com', name: 'Ada', nativeUser: null },
  { emailVerified: 1, email: 'ada@gmail.com', name: 'Ada', nativeUser: null },
  {
    emailVerified: 'true',
    email: 'ada@gmail.com',
    name: 'Ada',
    nativeUser: { username: 'ada@gmail.com', status: 'CONFIRMED' },
  },
  {
    emailVerified: 'true',
    email: 'ada@gmail.com',
    name: 'Ada',
    nativeUser: { username: 'ada@gmail.com', status: 'UNCONFIRMED' },
  },
  {
    emailVerified: 'true',
    email: 'ada@gmail.com',
    name: undefined,
    nativeUser: { username: 'ada@gmail.com', status: 'OTHER' },
  },
  {
    emailVerified: 'false',
    email: 'ada@gmail.com',
    name: 'Ada',
    nativeUser: { username: 'ada@gmail.com', status: 'CONFIRMED' },
  },
];

describe('decideFederatedLink parity with the API', () => {
  it('answers exactly what the API function answers', () => {
    const apiDecide = loadApiDecideFederatedLink();
    const ours = CASES.map((input) => decideFederatedLink(input));
    const theirs = CASES.map((input) => apiDecide(input));
    expect(ours).toEqual(theirs);
  });
});
