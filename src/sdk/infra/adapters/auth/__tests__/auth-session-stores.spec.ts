import { describe, expect, it } from 'vitest';

import {
  STORED_AUTH_SESSION_API_VERSION,
  type StoredAuthSessionV1,
} from '@/sdk/domain/entities/auth/stored-auth-session';
import type { IAuthSessionStore } from '@/sdk/domain/ports/out/auth-session-store';
import type { WaldeAuthStorage } from '@/sdk/domain/ports/out/auth-storage';
import {
  DEFAULT_POOL_STORAGE_KEY,
  LocalStorageAuthSessionStore,
} from '../local-storage-auth-session-store';
import { MemoryAuthSessionStore } from '../memory-auth-session-store';

const SESSION: StoredAuthSessionV1 = {
  apiVersion: STORED_AUTH_SESSION_API_VERSION,
  userPoolId: 'eu-central-1_pool',
  clientId: 'client',
  idToken: 'id',
  accessToken: 'access',
  refreshToken: 'refresh',
  expiresAt: 1,
};

function mapStorage(): WaldeAuthStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

const STORES: ReadonlyArray<readonly [string, () => IAuthSessionStore]> = [
  ['LocalStorageAuthSessionStore', () => new LocalStorageAuthSessionStore(mapStorage(), null)],
  ['MemoryAuthSessionStore', () => new MemoryAuthSessionStore()],
];

describe.each(STORES)('the default pool record of %s', (_, createStore) => {
  it('lasts as long as the session of the default pool', () => {
    const store = createStore();
    expect(store.readDefaultPool()).toBeNull();

    store.write('members', SESSION, { isDefaultPool: true });
    store.write('staff', SESSION, { isDefaultPool: false });
    expect(store.readDefaultPool()).toBe('members');

    store.clear('staff');
    expect(store.readDefaultPool()).toBe('members');
    store.clear('members');
    expect(store.readDefaultPool()).toBeNull();
  });

  it('follows a site that changes its default pool', () => {
    const store = createStore();
    store.write('members', SESSION, { isDefaultPool: true });

    store.recordDefaultPool('members', false);
    expect(store.readDefaultPool()).toBeNull();

    store.recordDefaultPool('staff', true);
    store.recordDefaultPool('members', false);
    expect(store.readDefaultPool()).toBe('staff');
  });
});

describe('the default pool record in a storage', () => {
  it('goes with a session that is removed because it is corrupt', () => {
    const storage = mapStorage();
    const store = new LocalStorageAuthSessionStore(storage, null);
    store.write('members', SESSION, { isDefaultPool: true });
    storage.setItem('walde.auth.members', '{not-json');

    expect(store.read('members')).toBeNull();

    expect([...storage.items.keys()]).toEqual([]);
  });

  it.each([
    ['malformed JSON', '{not-json'],
    ['the version of a newer SDK', JSON.stringify({ apiVersion: '2027-01-01', pool: 'members' })],
    ['no pool name', JSON.stringify({ apiVersion: '2026-12-22', pool: '' })],
    ['a session', JSON.stringify(SESSION)],
  ])('is unknown, and left alone, when the item holds %s', (_, value) => {
    const storage = mapStorage();
    storage.setItem(DEFAULT_POOL_STORAGE_KEY, value);
    const store = new LocalStorageAuthSessionStore(storage, null);

    store.recordDefaultPool('members', true);

    expect(store.readDefaultPool()).toBeNull();
    expect(storage.items.get(DEFAULT_POOL_STORAGE_KEY)).toBe(value);
  });

  it('is written by an authStorage that answers undefined for a missing item', () => {
    const items: Record<string, string> = {};
    const store = new LocalStorageAuthSessionStore(
      {
        getItem: (key) => items[key],
        setItem: (key, value) => {
          items[key] = value;
        },
        removeItem: (key) => {
          delete items[key];
        },
      },
      null,
    );

    store.write('members', SESSION, { isDefaultPool: true });

    expect(store.readDefaultPool()).toBe('members');
  });
});
