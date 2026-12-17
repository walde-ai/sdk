import { describe, expect, it, vi } from 'vitest';

import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import { WriterApiCloudApiUploadCredentialsRepo } from '@/sdk/infra/adapters/repositories/writer-api-cloud-api-upload-credentials-repo';

const PAYLOAD = {
  accessKeyId: 'ak',
  secretAccessKey: 'sk',
  sessionToken: 'st',
  expiration: '2026-12-17T11:04:05.000Z',
  region: 'eu-central-1',
  bucketName: 'site-1-deploy',
};

function backendAnswering(payload: unknown): BackendCommunication {
  return {
    get: vi.fn(),
    post: vi.fn(async () => payload),
    put: vi.fn(),
    delete: vi.fn(),
  } as unknown as BackendCommunication;
}

describe('WriterApiCloudApiUploadCredentialsRepo', () => {
  it('answers raw alone when the response carries no bundleEncodings, as every API before the member does', async () => {
    const backend = backendAnswering(PAYLOAD);
    const credentials = await new WriterApiCloudApiUploadCredentialsRepo(backend).request('site-1');

    expect(backend.post).toHaveBeenCalledWith('/v1/sites/site-1/request-cloud-api-upload', {});
    expect(credentials).toEqual({
      accessKeyId: 'ak',
      secretAccessKey: 'sk',
      sessionToken: 'st',
      bucketName: 'site-1-deploy',
      region: 'eu-central-1',
      bundleEncodings: ['raw'],
    });
  });

  it('answers the bundleEncodings the response carries, as given', async () => {
    const backend = backendAnswering({ ...PAYLOAD, bundleEncodings: ['raw', 'gzip'] });
    const credentials = await new WriterApiCloudApiUploadCredentialsRepo(backend).request('site-1');
    expect(credentials.bundleEncodings).toEqual(['raw', 'gzip']);
  });

  it('wraps a failed request in a WaldeUnexpectedError', async () => {
    const backend = {
      get: vi.fn(),
      post: vi.fn(async () => { throw new Error('boom'); }),
      put: vi.fn(),
      delete: vi.fn(),
    } as unknown as BackendCommunication;
    await expect(new WriterApiCloudApiUploadCredentialsRepo(backend).request('site-1')).rejects.toBeInstanceOf(WaldeUnexpectedError);
  });
});
