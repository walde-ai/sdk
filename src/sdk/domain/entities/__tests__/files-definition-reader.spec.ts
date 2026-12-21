import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError, WaldeFilesError, WaldeValidationError } from '@/sdk/domain/errors';
import { readFilesModule } from '@/sdk/domain/interactors/cloud/read-files-module';
import { WaldeFiles } from '../files';
import { FilesDefinitionReader } from '../files-definition-reader';
import { findGrantKind } from '../grant/grant-kinds';
import { filesBucketName, filesPrefix, filesSignerRoleName } from '../resource-names';

class ContractScans extends WaldeFiles {}

class Invoices extends WaldeFiles {
  static readonly accept = ['application/pdf', 'image/*'];
  static readonly maxSizeBytes = 25 * 1024 * 1024;
  static readonly terminationProtection = WaldeFiles.TERMINATION_PROTECTION_DISABLED;
}

function storeWith(settings: Record<string, unknown>): typeof WaldeFiles {
  const store = class Probe extends WaldeFiles {};
  for (const [key, value] of Object.entries(settings)) {
    Object.defineProperty(store, key, { value });
  }
  return store;
}

const reader = new FilesDefinitionReader();
const FILE = '/p/dev/cloud/src/files/probe.ts';

function refusalOf(read: () => unknown): WaldeConfigurationError {
  try {
    read();
  } catch (error) {
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    return error as WaldeConfigurationError;
  }
  throw new Error('expected a refusal');
}

describe('FilesDefinitionReader', () => {
  it('reads an empty subclass as a private store of any content type, 10 MiB, protected, named by its file', () => {
    const definition = reader.fromModule({ ContractScans }, '/p/dev/cloud/src/files/contract-scans.ts');
    expect(definition.name).toBe('contract-scans');
    expect(definition.filesClass).toBe(ContractScans);
    expect(definition.access).toBe('private');
    expect(definition.accept).toEqual(['*/*']);
    expect(definition.maxSizeBytes).toBe(10485760);
    expect(definition.terminationProtection).toBe(true);
    expect(definition.prefix).toBe('private/contract-scans/');
  });

  it('reads declared settings and names a class by its kebab-case form at run time', () => {
    const definition = reader.fromClass(Invoices);
    expect(definition.name).toBe('invoices');
    expect(definition.accept).toEqual(['application/pdf', 'image/*']);
    expect(definition.maxSizeBytes).toBe(26214400);
    expect(definition.terminationProtection).toBe(false);
  });

  it('rule 1: refuses a default export, no class, and two classes', () => {
    expect(refusalOf(() => reader.fromModule({ default: ContractScans }, '/p/src/files/contract-scans.ts')).message)
      .toContain('breaks rule 1');
    expect(refusalOf(() => reader.fromModule({ LIMIT: 3 }, '/p/src/files/contract-scans.ts')).message)
      .toContain('exports no class that extends WaldeFiles');
    expect(refusalOf(() => reader.fromModule({ ContractScans, Invoices }, '/p/src/files/contract-scans.ts')).message)
      .toContain('exports 2 classes');
  });

  it('rule 2: refuses a class not named after its file', () => {
    const error = refusalOf(() => reader.fromModule({ Invoices }, '/p/src/files/contract-scans.ts'));
    expect(error.message).toContain('breaks rule 2');
    expect(error.message).toContain('"ContractScans"');
  });

  it('refuses a file name that breaks the name rule', () => {
    expect(refusalOf(() => reader.fromModule({ ContractScans }, '/p/src/files/Contract_Scans.ts')).message)
      .toContain('breaks the file store name rule');
  });

  it('rule 3: refuses an access other than WaldeFiles.PRIVATE or WaldeFiles.PUBLIC', () => {
    const error = refusalOf(() => reader.fromModule({ Probe: storeWith({ access: 'shared' }) }, FILE));
    expect(error.message).toContain('breaks rule 3');
    expect(error.message).toContain('WaldeFiles.PRIVATE or WaldeFiles.PUBLIC');
  });

  it('reads a public store whose accept lists members of WaldeFiles.PUBLIC_SAFE_CONTENT_TYPES under the public prefix', () => {
    const definition = reader.fromModule(
      { Probe: storeWith({ access: WaldeFiles.PUBLIC, accept: ['image/png', 'image/jpeg', 'application/pdf'] }) },
      FILE,
    );
    expect(definition.access).toBe('public');
    expect(definition.accept).toEqual(['image/png', 'image/jpeg', 'application/pdf']);
    expect(definition.prefix).toBe('public/probe/');
  });

  it('rule 7: refuses a public store with no accept, a pattern, or a type outside the closed list, naming the entry', () => {
    const missing = refusalOf(() => reader.fromModule({ Probe: storeWith({ access: WaldeFiles.PUBLIC }) }, FILE));
    expect(missing.message).toContain('breaks rule 7');
    expect(missing.message).toContain('declares the content types it accepts');
    for (const entry of ['image/*', 'text/html', 'image/svg+xml', 'application/octet-stream']) {
      const error = refusalOf(() => reader.fromModule({ Probe: storeWith({ access: WaldeFiles.PUBLIC, accept: [entry] }) }, FILE));
      expect(error.message).toContain('breaks rule 7');
      expect(error.message).toContain(`The entry "${entry}" is not a member of WaldeFiles.PUBLIC_SAFE_CONTENT_TYPES`);
    }
  });

  it('exposes the 31 public-safe content types in table order, frozen', () => {
    expect(WaldeFiles.PUBLIC_SAFE_CONTENT_TYPES).toHaveLength(31);
    expect(WaldeFiles.PUBLIC_SAFE_CONTENT_TYPES[0]).toBe('image/jpeg');
    expect(WaldeFiles.PUBLIC_SAFE_CONTENT_TYPES[30]).toBe('application/zip');
    expect(Object.isFrozen(WaldeFiles.PUBLIC_SAFE_CONTENT_TYPES)).toBe(true);
    expect(WaldeFiles.PUBLIC).toBe('public');
  });

  it.each([
    ['not an array', 'image/png'],
    ['empty', []],
    ['upper case', ['Image/PNG']],
    ['a bare type', ['image']],
    ['a wildcard type', ['*/png']],
    ['a duplicate', ['image/png', 'image/png']],
    ['too many entries', Array.from({ length: 51 }, (_, index) => `image/x${index}`)],
  ])('rule 4: refuses an accept that is %s', (_label, accept) => {
    expect(refusalOf(() => reader.fromModule({ Probe: storeWith({ accept }) }, FILE)).message).toContain('breaks rule 4');
  });

  it('rule 4: accepts fifty entries and the */* entry', () => {
    const accept = Array.from({ length: 50 }, (_, index) => `image/x${index}`);
    expect(reader.fromModule({ Probe: storeWith({ accept }) }, FILE).accept).toHaveLength(50);
    expect(reader.fromModule({ Probe: storeWith({ accept: ['*/*'] }) }, FILE).accept).toEqual(['*/*']);
  });

  it.each([0, -1, 1.5, 5368709121, '10', Number.NaN])('rule 5: refuses maxSizeBytes %s', (maxSizeBytes) => {
    expect(refusalOf(() => reader.fromModule({ Probe: storeWith({ maxSizeBytes }) }, FILE)).message).toContain('breaks rule 5');
  });

  it('rule 5: accepts 1 and 5368709120', () => {
    expect(reader.fromModule({ Probe: storeWith({ maxSizeBytes: 1 }) }, FILE).maxSizeBytes).toBe(1);
    expect(reader.fromModule({ Probe: storeWith({ maxSizeBytes: 5368709120 }) }, FILE).maxSizeBytes).toBe(5368709120);
  });

  it('rule 6: refuses a terminationProtection that is not a boolean', () => {
    expect(refusalOf(() => reader.fromModule({ Probe: storeWith({ terminationProtection: 'yes' }) }, FILE)).message)
      .toContain('breaks rule 6');
  });

  it('fromClass refuses a value that is not a file store class', () => {
    expect(refusalOf(() => reader.fromClass(class Plain {})).message).toContain('requires a file store class');
    expect(refusalOf(() => reader.fromClass(WaldeFiles)).message).toContain('requires a file store class');
  });

  it('readFilesModule returns the frozen descriptor of a module', () => {
    const descriptor = readFilesModule({ Invoices }, '/p/dev/cloud/src/files/invoices.ts');
    expect(descriptor).toEqual({
      name: 'invoices',
      access: 'private',
      accept: ['application/pdf', 'image/*'],
      maxSizeBytes: 26214400,
      terminationProtection: false,
    });
    expect(Object.isFrozen(descriptor)).toBe(true);
    expect(Object.isFrozen(descriptor.accept)).toBe(true);
  });

  it('registers the files grant kind with its two capabilities', () => {
    const kind = findGrantKind('files');
    expect(kind?.capabilities).toEqual(['read', 'write']);
  });
});

describe('FilesDefinition', () => {
  const definition = reader.fromClass(Invoices);

  it.each([
    'a.pdf',
    'tenants/acme/2026/scan_01.PDF',
    Array.from({ length: 10 }, () => 'a').join('/'),
    'x'.repeat(128),
  ])('accepts the path %s', (path) => {
    expect(definition.validatePath(path)).toBe(path);
  });

  it.each([
    ['empty', ''],
    ['a leading slash', '/a.pdf'],
    ['a trailing slash', 'a/'],
    ['a double slash', 'a//b'],
    ['a dot segment', 'a/../b'],
    ['a segment starting with a dot', '.hidden'],
    ['a space', 'a b.pdf'],
    ['eleven segments', Array.from({ length: 11 }, () => 'a').join('/')],
    ['a 129-character segment', 'x'.repeat(129)],
    ['over 512 bytes', Array.from({ length: 5 }, () => 'x'.repeat(110)).join('/')],
    ['not a string', 42],
  ])('refuses a path with %s', (_label, path) => {
    expect(() => definition.validatePath(path)).toThrow(WaldeValidationError);
  });

  it('accepts an empty list prefix, a path, and a path with a trailing slash', () => {
    expect(definition.validateListPrefix('')).toBe('');
    expect(definition.validateListPrefix('tenants/acme/')).toBe('tenants/acme/');
    expect(definition.validateListPrefix('tenants/ac')).toBe('tenants/ac');
    expect(() => definition.validateListPrefix('/')).toThrow(WaldeValidationError);
  });

  it('matches a content type case-insensitively, ignoring parameters, against exact and type/* entries', () => {
    expect(definition.validateContentType('application/pdf', 'a.pdf')).toBeNull();
    expect(definition.validateContentType('Application/PDF; charset=binary', 'a.pdf')).toBeNull();
    expect(definition.validateContentType('image/png', 'a.png')).toBeNull();
    const refused = definition.validateContentType('text/plain', 'a.txt');
    expect(refused).toBeInstanceOf(WaldeFilesError);
    expect(refused?.reason).toBe('content-type-refused');
  });

  it('refuses a size over the limit with too-large, and accepts the limit itself', () => {
    expect(definition.validateSize(26214400, 'a.pdf', { maxBytes: 26214400, source: 'maxSizeBytes' })).toBeNull();
    expect(definition.validateSize(26214401, 'a.pdf', { maxBytes: 26214400, source: 'maxSizeBytes' })?.reason).toBe('too-large');
  });

  it('refuses a write content type without a slash', () => {
    expect(() => definition.validateWriteContentType('pdf')).toThrow(WaldeValidationError);
    expect(definition.validateWriteContentType('application/pdf')).toBe('application/pdf');
  });
});

describe('file store resource names', () => {
  it('names the bucket, the prefix and the signer role', () => {
    expect(filesBucketName('site-1')).toBe('site-1-files');
    expect(filesPrefix('private', 'contract-scans')).toBe('private/contract-scans/');
    expect(filesPrefix('public', 'avatars')).toBe('public/avatars/');
    expect(filesSignerRoleName('site-1', 'a1b2c3d4')).toBe('CloudApiFilesSignerRole-site-1-a1b2c3d4');
  });
});
