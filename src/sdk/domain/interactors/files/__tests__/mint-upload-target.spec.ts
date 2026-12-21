import { describe, expect, it } from 'vitest';

import { err, ok } from '@/std';
import { WaldeFilesAccessError, WaldeFilesEngineError, WaldeFilesError, WaldeValidationError } from '@/sdk/domain/errors';
import { WaldeFiles } from '@/sdk/domain/entities/files';
import { FilesDefinitionReader } from '@/sdk/domain/entities/files-definition-reader';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { FilesUploadSignRequest, IFilesTargetSigner } from '@/sdk/domain/ports/out/files-target-signer';
import { FilesFuture } from '@/sdk/infra/futures/files-future';
import { MintUploadTarget } from '../mint-upload-target';

class Avatars extends WaldeFiles {
  static readonly access = WaldeFiles.PUBLIC;
  static readonly accept = ['image/png', 'image/jpeg'];
  static readonly maxSizeBytes = 2048;
}

const LOGGER: ITaskLogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const definition = new FilesDefinitionReader().fromClass(Avatars);

function signerRecording(requests: FilesUploadSignRequest[]): IFilesTargetSigner {
  return {
    sign: async () => { throw new Error('an upload target signs no download'); },
    uploadTarget: async (request) => {
      requests.push(request);
      return ok({ url: 'https://storage.example/', fields: Object.freeze({ key: `${request.prefix}${request.path}` }), expiresAt: '2026-12-18T10:10:00.000Z' });
    },
  };
}

function mint(permissions: unknown[], signer: IFilesTargetSigner): MintUploadTarget {
  return new MintUploadTarget({ grants: WaldeGrantSet.fromPermissions(permissions, 'AvatarDesk'), signer, logger: LOGGER });
}

describe('MintUploadTarget', () => {
  it('signs the exact path, content type and maxSizeBytes under the store prefix, answering a POST target', async () => {
    const requests: FilesUploadSignRequest[] = [];
    const target = (await mint([Avatars.grant().write()], signerRecording(requests))
      .execute({ definition, path: 'users/u1.png', contentType: 'image/png' })).unwrap();
    expect(target).toEqual({
      path: 'users/u1.png',
      method: 'POST',
      url: 'https://storage.example/',
      fields: { key: 'public/avatars/users/u1.png' },
      expiresAt: '2026-12-18T10:10:00.000Z',
    });
    expect(requests).toEqual([{
      store: 'avatars',
      prefix: 'public/avatars/',
      path: 'users/u1.png',
      contentType: 'image/png',
      maxSizeBytes: 2048,
      logger: LOGGER,
    }]);
  });

  it('needs write, naming the grant to add, and signs nothing without it', async () => {
    const requests: FilesUploadSignRequest[] = [];
    const refused = (await mint([Avatars.grant().read()], signerRecording(requests))
      .execute({ definition, path: 'u1.png', contentType: 'image/png' })).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeFilesAccessError);
    expect(refused.message).toContain('Avatars.grant().write()');
    expect(requests).toHaveLength(0);
  });

  it('refuses a content type outside accept with content-type-refused', async () => {
    const requests: FilesUploadSignRequest[] = [];
    const refused = (await mint([Avatars.grant().write()], signerRecording(requests))
      .execute({ definition, path: 'u1.gif', contentType: 'image/gif' })).unwrapErr();
    expect((refused as WaldeFilesError).reason).toBe('content-type-refused');
    expect(requests).toHaveLength(0);
  });

  it('answers a signer failure as it comes', async () => {
    const failing: IFilesTargetSigner = {
      sign: async () => { throw new Error('unused'); },
      uploadTarget: async () => err(new WaldeFilesEngineError('signing failed', new Error('boom'))),
    };
    const refused = (await mint([Avatars.grant().write()], failing).execute({ definition, path: 'u1.png', contentType: 'image/png' })).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeFilesEngineError);
  });
});

describe('FilesFuture.uploadTarget', () => {
  function future(): FilesFuture {
    return new FilesFuture({
      engineFactory: () => { throw new Error('an upload target reaches no engine'); },
      grants: WaldeGrantSet.fromPermissions([Avatars.grant().write()], 'AvatarDesk'),
      signer: () => signerRecording([]),
      logger: () => LOGGER,
    }, definition);
  }

  it('resolves the target through MintUploadTarget, with no engine', async () => {
    const target = (await future().uploadTarget('u1.png', { contentType: 'image/png' }).resolve()).unwrap();
    expect(target.method).toBe('POST');
    expect(target.fields).toEqual({ key: 'public/avatars/u1.png' });
  });

  it('throws on the spot for a path or a content type that breaks the rules', () => {
    expect(() => future().uploadTarget('../u1.png', { contentType: 'image/png' })).toThrow(WaldeValidationError);
    expect(() => future().uploadTarget('u1.png', { contentType: 'png' })).toThrow(WaldeValidationError);
    expect(() => future().uploadTarget('u1.png', null as unknown as { contentType: string })).toThrow(WaldeValidationError);
  });
});
