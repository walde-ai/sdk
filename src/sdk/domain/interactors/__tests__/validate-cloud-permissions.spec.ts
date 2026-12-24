import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { validateCloudPermissions } from '../cloud/validate-cloud-permissions';

const STORES = [{ name: 'leads' }, { name: 'notes' }];
const USER_POOLS = [{ name: 'users' }, { name: 'staff' }];

describe('validateCloudPermissions', () => {
  it('accepts grants of defined stores and defined user pools', () => {
    expect(() =>
      validateCloudPermissions(
        STORES,
        [
          {
            name: 'alpha-api',
            file: '/project/src/apis/alpha-api.ts',
            permissions: [
              { kind: 'store', name: 'leads', capabilities: ['read', 'write'] },
              { kind: 'user-pool', name: 'users', capabilities: ['read', 'invite'] },
            ],
          },
          { name: 'beta-api', file: '/project/src/apis/beta-api.ts', permissions: [] },
        ],
        USER_POOLS,
      ),
    ).not.toThrow();
  });

  it('refuses a handler that grants a store the stores directory does not define, naming the file', () => {
    const attempt = (): unknown =>
      validateCloudPermissions(
        [STORES[0]],
        [
          {
            name: 'alpha-api',
            file: '/project/src/apis/alpha-api.ts',
            permissions: [{ kind: 'store', name: 'notes', capabilities: ['read'] }],
          },
        ],
        USER_POOLS,
      );
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow(
      'The Cloud API file "/project/src/apis/alpha-api.ts" grants the store "notes", which the stores directory does not define. Create dev/cloud/src/stores/notes.ts or remove the grant.',
    );
  });

  it('refuses a handler that grants a user pool the user pools directory does not define, naming the file', () => {
    const attempt = (): unknown =>
      validateCloudPermissions(
        STORES,
        [
          {
            name: 'alpha-api',
            file: '/project/src/apis/alpha-api.ts',
            permissions: [{ kind: 'user-pool', name: 'ghost', capabilities: ['read'] }],
          },
        ],
        USER_POOLS,
      );
    expect(attempt).toThrow(WaldeConfigurationError);
    expect(attempt).toThrow(
      'The Cloud API file "/project/src/apis/alpha-api.ts" grants the user pool "ghost", which the user pools directory does not define. Create dev/cloud/src/user-pools/ghost.ts or remove the grant.',
    );
  });

  it('does not refuse a store or user pool granted twice in one handler, because grants merge', () => {
    expect(() =>
      validateCloudPermissions(
        STORES,
        [
          {
            name: 'alpha-api',
            file: '/project/src/apis/alpha-api.ts',
            permissions: [
              { kind: 'store', name: 'leads', capabilities: ['read'] },
              { kind: 'store', name: 'leads', capabilities: ['write'] },
              { kind: 'user-pool', name: 'users', capabilities: ['read'] },
              { kind: 'user-pool', name: 'users', capabilities: ['invite'] },
            ],
          },
        ],
        USER_POOLS,
      ),
    ).not.toThrow();
  });

  it('refuses a store entry with no capability', () => {
    const attempt = (): unknown =>
      validateCloudPermissions(
        STORES,
        [
          {
            name: 'alpha-api',
            file: '/project/src/apis/alpha-api.ts',
            permissions: [{ kind: 'store', name: 'leads', capabilities: [] }],
          },
        ],
        USER_POOLS,
      );
    expect(attempt).toThrow(/grants the store "leads" with no capability/);
  });

  it('refuses an unknown store capability', () => {
    const attempt = (): unknown =>
      validateCloudPermissions(
        STORES,
        [
          {
            name: 'alpha-api',
            file: '/project/src/apis/alpha-api.ts',
            permissions: [{ kind: 'store', name: 'leads', capabilities: ['admin'] }],
          },
        ],
        USER_POOLS,
      );
    expect(attempt).toThrow(/unknown capability "admin"/);
  });

  it('refuses a user-pool entry with no capability or an unknown capability', () => {
    const emptyAttempt = (): unknown =>
      validateCloudPermissions(
        STORES,
        [
          {
            name: 'alpha-api',
            file: '/project/src/apis/alpha-api.ts',
            permissions: [{ kind: 'user-pool', name: 'users', capabilities: [] }],
          },
        ],
        USER_POOLS,
      );
    expect(emptyAttempt).toThrow(/grants the user pool "users" with no capability/);

    const unknownAttempt = (): unknown =>
      validateCloudPermissions(
        STORES,
        [
          {
            name: 'alpha-api',
            file: '/project/src/apis/alpha-api.ts',
            permissions: [{ kind: 'user-pool', name: 'users', capabilities: ['set-password'] }],
          },
        ],
        USER_POOLS,
      );
    expect(unknownAttempt).toThrow(/unknown capability "set-password"/);
  });

  it('accepts a grant of a defined file store, and refuses an undefined one, no capability, or an unknown capability', () => {
    const grant = (capabilities: unknown[], name = 'invoices'): unknown =>
      validateCloudPermissions(
        STORES,
        [{ name: 'alpha-api', file: '/project/src/apis/alpha-api.ts', permissions: [{ kind: 'files', name, capabilities: capabilities as never }] }],
        USER_POOLS,
        [],
        [],
        [{ name: 'invoices' }],
      );
    expect(() => grant(['read', 'write'])).not.toThrow();
    expect(() => grant(['read'], 'scans')).toThrow(
      'The Cloud API file "/project/src/apis/alpha-api.ts" grants the file store "scans", which the files directory does not define. Create dev/cloud/src/files/scans.ts or remove the grant.',
    );
    expect(() => grant([])).toThrow('grants the file store "invoices" with no capability');
    expect(() => grant(['delete'])).toThrow('grants unknown capability "delete" on the file store "invoices"; available capabilities are read, write.');
  });

  it('accepts a grant of a defined feed, and refuses an undefined one, no capability, or an unknown capability', () => {
    const grant = (capabilities: unknown[], name = 'order-status'): unknown =>
      validateCloudPermissions(
        STORES,
        [{ name: 'alpha-api', file: '/project/src/apis/alpha-api.ts', permissions: [{ kind: 'feed', name, capabilities: capabilities as never }] }],
        USER_POOLS,
        [],
        [],
        [],
        [{ name: 'order-status' }],
      );
    expect(() => grant(['publish'])).not.toThrow();
    expect(() => grant(['publish'], 'stock')).toThrow(
      'The Cloud API file "/project/src/apis/alpha-api.ts" grants the feed "stock", which the feeds directory does not define. Create dev/cloud/src/feeds/stock.ts or remove the grant.',
    );
    expect(() => grant([])).toThrow('grants the feed "order-status" with no capability');
    expect(() => grant(['read'])).toThrow('grants unknown capability "read" on the feed "order-status"; available capabilities are publish.');
  });
});
