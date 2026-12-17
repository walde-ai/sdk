import { describe, expect, it } from 'vitest';

import { decideFederatedLink } from '../decide-federated-link';

describe('decideFederatedLink', () => {
  it('refuses an email Google did not verify', () => {
    for (const emailVerified of ['false', false, undefined, null, 'TRUE', 1]) {
      expect(
        decideFederatedLink({ emailVerified, email: 'ada@gmail.com', name: 'Ada', nativeUser: null }),
      ).toEqual({ kind: 'refuse', message: 'Google did not verify this email address.' });
    }
  });

  it('accepts the string "true" Cognito passes and the boolean true', () => {
    expect(
      decideFederatedLink({ emailVerified: 'true', email: 'Ada@Gmail.com', name: 'Ada', nativeUser: null }).kind,
    ).toBe('create-and-link');
    expect(
      decideFederatedLink({ emailVerified: true, email: 'ada@gmail.com', name: 'Ada', nativeUser: null }).kind,
    ).toBe('create-and-link');
  });

  it('links a confirmed native user', () => {
    expect(
      decideFederatedLink({
        emailVerified: 'true',
        email: 'ada@gmail.com',
        name: 'Ada',
        nativeUser: { username: 'ada@gmail.com', status: 'CONFIRMED' },
      }),
    ).toEqual({ kind: 'link', username: 'ada@gmail.com' });
  });

  it('confirms and links an unconfirmed native user', () => {
    expect(
      decideFederatedLink({
        emailVerified: 'true',
        email: 'ada@gmail.com',
        name: 'Ada',
        nativeUser: { username: 'ada@gmail.com', status: 'UNCONFIRMED' },
      }),
    ).toEqual({ kind: 'confirm-and-link', username: 'ada@gmail.com' });
  });

  it('links a native user in another state, such as FORCE_CHANGE_PASSWORD', () => {
    expect(
      decideFederatedLink({
        emailVerified: 'true',
        email: 'ada@gmail.com',
        name: undefined,
        nativeUser: { username: 'ada@gmail.com', status: 'OTHER' },
      }),
    ).toEqual({ kind: 'link', username: 'ada@gmail.com' });
  });

  it('creates and links a user with the lowercased email and an empty name when Google reports none', () => {
    expect(
      decideFederatedLink({ emailVerified: 'true', email: 'Ada.Lovelace@Gmail.COM', name: undefined, nativeUser: null }),
    ).toEqual({ kind: 'create-and-link', email: 'ada.lovelace@gmail.com', name: '' });
    expect(
      decideFederatedLink({ emailVerified: 'true', email: 'ada@gmail.com', name: 'Ada Lovelace', nativeUser: null }),
    ).toEqual({ kind: 'create-and-link', email: 'ada@gmail.com', name: 'Ada Lovelace' });
  });
});
