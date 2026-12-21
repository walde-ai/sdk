/**
 * Compile-time pins for file store grants and `this.cloud().files(...)`
 * (spec issues/2026-12-18-file-storage/spec-01-private-file-stores.md): a
 * method the grants do not cover does not compile, and an ungranted store
 * does not compile at all.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

import { WaldeApi } from '../api';
import { WaldeFiles } from '../files';
import { WaldeStore } from '../store';
import type { WaldeDownloadTarget, WaldeFile, WaldeFileBody, WaldeFilesPage, WaldeUploadTarget } from '../file';
import { MakeWalde } from '../../../make-walde';

function acceptingSchema<T>(): { safeParse(input: unknown): { success: true; data: T } } {
  return { safeParse: (input): { success: true; data: T } => ({ success: true, data: input as T }) };
}

class ContractScans extends WaldeFiles {
  static readonly accept = ['application/pdf'];
  // A brand member keeps the stores structurally distinct for the checker.
  static readonly kindOfScan = 'contract';
}

class Avatars extends WaldeFiles {
  static readonly accept = ['image/*'];
  static readonly kindOfAvatar = 'profile';
}

class Unused extends WaldeFiles {
  static readonly unusedBrand = 'unused';
}

class LeadsStore extends WaldeStore {}

// 1. read and write: every method compiles with its exact type.
class ScanDesk extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [ContractScans.grant().read().write(), Avatars.grant().read(), LeadsStore.grant().read()];

  async handler(): Promise<void> {
    const scans = this.cloud().files(ContractScans);
    const put: Promise<Result<WaldeFile, WaldeError>> = scans.put('a.pdf', { body: new Uint8Array(), contentType: 'application/pdf' }).resolve();
    const putText: Promise<Result<WaldeFile, WaldeError>> = scans.put('a.txt', { body: 'text', contentType: 'application/pdf' }).resolve();
    const got: Promise<Result<Option<WaldeFile>, WaldeError>> = scans.get('a.pdf').resolve();
    const read: Promise<Result<Option<WaldeFileBody>, WaldeError>> = scans.read('a.pdf', { maxBytes: 1024 }).resolve();
    const deleted: Promise<Result<void, WaldeError>> = scans.delete('a.pdf').resolve();
    const page: Promise<Result<WaldeFilesPage, WaldeError>> = scans.list('tenants/').limit(10).cursor('').resolve();
    const target: Promise<Result<WaldeDownloadTarget, WaldeError>> = scans.downloadTarget('a.pdf').resolve();
    const upload: Promise<Result<WaldeUploadTarget, WaldeError>> = scans.uploadTarget('a.pdf', { contentType: 'application/pdf' }).resolve();
    void [put, putText, got, read, deleted, page, target, upload];
    // @ts-expect-error -- uploadTarget needs the content type.
    void scans.uploadTarget('a.pdf');

    // @ts-expect-error -- a body is bytes or a string.
    void scans.put('a.pdf', { body: 42, contentType: 'application/pdf' });
    // @ts-expect-error -- read needs maxBytes.
    void scans.read('a.pdf');

    // Avatars is granted read only: reads compile, writes do not.
    const avatars = this.cloud().files(Avatars);
    void avatars.get('me.png').resolve();
    void avatars.list('').resolve();
    void avatars.downloadTarget('me.png').resolve();
    void avatars.read('me.png', { maxBytes: 10 }).resolve();
    // @ts-expect-error -- put needs Avatars.grant().write().
    void avatars.put('me.png', { body: '', contentType: 'image/png' });
    // @ts-expect-error -- delete needs Avatars.grant().write().
    void avatars.delete('me.png');
    // @ts-expect-error -- uploadTarget needs Avatars.grant().write().
    void avatars.uploadTarget('me.png', { contentType: 'image/png' });

    // @ts-expect-error -- Unused is not granted at all.
    void this.cloud().files(Unused);
  }
}

// 2. write only: writes compile, reads do not.
class ScanDrop extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [ContractScans.grant().write()];

  async handler(): Promise<void> {
    const scans = this.cloud().files(ContractScans);
    void scans.put('a.pdf', { body: '', contentType: 'application/pdf' }).resolve();
    void scans.delete('a.pdf').resolve();
    void scans.uploadTarget('a.pdf', { contentType: 'application/pdf' }).resolve();
    // @ts-expect-error -- get needs ContractScans.grant().read().
    void scans.get('a.pdf');
    // @ts-expect-error -- downloadTarget needs ContractScans.grant().read().
    void scans.downloadTarget('a.pdf');
  }
}

// 3. the frontend (spec-02): the generated registry names the stores;
// url compiles on a public store only, and files() uploads with a target.
class PublicAvatars extends WaldeFiles {
  static readonly access = WaldeFiles.PUBLIC;
  static readonly accept = ['image/png'];
}

declare module '../files-registry' {
  interface WaldeFilesRegistry {
    stores: {
      'public-avatars': typeof PublicAvatars;
      'contract-scans': typeof ContractScans;
    };
  }
}

function frontend(target: WaldeUploadTarget, file: Blob): void {
  const walde = MakeWalde({ url: 'https://example.com' });
  const address: string = walde.files('public-avatars').url('u/1.png');
  void address;
  // @ts-expect-error -- this file store is private: mint a downloadTarget from a handler.
  void walde.files('contract-scans').url('a.pdf');
  // @ts-expect-error -- the registry names no such store.
  void walde.files('invoices');
  // @ts-expect-error -- url takes a path.
  void walde.files('public-avatars').url();
  const uploaded: Promise<Result<void, WaldeError>> = walde.files().upload(target, file).resolve();
  void uploaded;
}

void [ScanDesk, ScanDrop, frontend];
