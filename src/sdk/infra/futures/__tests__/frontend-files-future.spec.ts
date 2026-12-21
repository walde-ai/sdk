import { describe, expect, it } from 'vitest';

import { WaldeValidationError } from '@/sdk/domain/errors';
import { FrontendFilesFuture } from '../frontend-files-future';

describe("walde.files('<name>').url(path)", () => {
  it('builds <origin>/_walde/files/<store>/<path> from the configured origin, with no I/O', () => {
    expect(new FrontendFilesFuture('https://example.com/', 'avatars').url('users/u_1.png')).toBe('https://example.com/_walde/files/avatars/users/u_1.png');
    expect(new FrontendFilesFuture('https://example.com//', 'avatars').url('a.png')).toBe('https://example.com/_walde/files/avatars/a.png');
  });

  it('refuses a path that breaks the path rule, naming the store', () => {
    expect(() => new FrontendFilesFuture('https://example.com', 'avatars').url('../a.png')).toThrow(WaldeValidationError);
    expect(() => new FrontendFilesFuture('https://example.com', 'avatars').url('../a.png')).toThrow(/file store "avatars" breaks the path rule/);
  });

  it('refuses a name that is not a file store name', () => {
    expect(() => new FrontendFilesFuture('https://example.com', 'Avatars')).toThrow(WaldeValidationError);
    expect(() => new FrontendFilesFuture('https://example.com', '../x')).toThrow(WaldeValidationError);
  });
});
