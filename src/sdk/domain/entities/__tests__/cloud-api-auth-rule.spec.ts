import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeApi } from '../api';
import { WaldeAuth } from '../auth-rule';
import {
  PUBLIC_CLOUD_API_AUTH_RULE,
  buildPublicManifestApis,
  cloudApiAuthPools,
  readApiAuth,
} from '../cloud-api-auth-rule';
import { WaldeUserGroup } from '../user-group';
import { WaldeUserPool } from '../user-pool';
import { UserPoolDefinitionReader } from '../user-pool-definition-reader';

class UsersUserPool extends WaldeUserPool {
  static readonly default = true;
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
    publisher: WaldeUserGroup.group(),
  };
}

class StaffUserPool extends WaldeUserPool {
  static readonly groups = {
    support: WaldeUserGroup.group(),
  };
}

class UnregisteredUserPool extends WaldeUserPool {
  static readonly groups = {
    ghost: WaldeUserGroup.group(),
  };
}

function makeApi(auth?: unknown): WaldeApi<undefined, void> {
  class TestApi extends WaldeApi<undefined, void> {
    readonly inputSchema = {
      safeParse: (input: unknown): { success: true; data: undefined } => ({
        success: true,
        data: input as undefined,
      }),
    };
    async handler(): Promise<void> {
      return;
    }
  }
  const instance = new TestApi();
  if (arguments.length > 0) {
    (instance as { auth: unknown }).auth = auth;
  }
  return instance;
}

describe('readApiAuth', () => {
  const reader = new UserPoolDefinitionReader();
  const usersPool = reader.fromClass(UsersUserPool);
  const staffPool = reader.fromClass(StaffUserPool);
  const twoPools = [usersPool, staffPool];

  it('normalizes omitted auth to public with no pools and required signed-in default pool with pools', () => {
    const api = makeApi();
    expect(readApiAuth({ apiInstance: api, pools: [], filePath: 'apis/hello.ts' })).toEqual(
      PUBLIC_CLOUD_API_AUTH_RULE,
    );
    expect(readApiAuth({ apiInstance: api, pools: twoPools, filePath: 'apis/hello.ts' })).toEqual({
      mode: 'required',
      branches: [{ pool: 'users', rule: 'signed-in', values: [] }],
    });
  });

  it('normalizes a duck-typed handler without auth identically', () => {
    const duck = { inputSchema: {}, handler: async () => undefined };
    expect(readApiAuth({ apiInstance: duck, pools: [], filePath: 'apis/duck.ts' })).toEqual(
      PUBLIC_CLOUD_API_AUTH_RULE,
    );
    expect(readApiAuth({ apiInstance: duck, pools: [staffPool], filePath: 'apis/duck.ts' })).toEqual({
      mode: 'required',
      branches: [{ pool: 'staff', rule: 'signed-in', values: [] }],
    });
  });

  it('normalizes public(), optional(), and pool(P).optional()', () => {
    expect(
      readApiAuth({ apiInstance: makeApi(WaldeAuth.public()), pools: [], filePath: 'apis/a.ts' }),
    ).toEqual(PUBLIC_CLOUD_API_AUTH_RULE);
    expect(
      readApiAuth({
        apiInstance: makeApi(WaldeAuth.public()),
        pools: twoPools,
        filePath: 'apis/a.ts',
      }),
    ).toEqual(PUBLIC_CLOUD_API_AUTH_RULE);

    expect(
      readApiAuth({
        apiInstance: makeApi(WaldeAuth.optional()),
        pools: twoPools,
        filePath: 'apis/b.ts',
      }),
    ).toEqual({
      mode: 'optional',
      branches: [{ pool: 'users', rule: 'signed-in', values: [] }],
    });

    expect(
      readApiAuth({
        apiInstance: makeApi(WaldeAuth.pool(StaffUserPool).optional()),
        pools: twoPools,
        filePath: 'apis/c.ts',
      }),
    ).toEqual({
      mode: 'optional',
      branches: [{ pool: 'staff', rule: 'signed-in', values: [] }],
    });
  });

  it('normalizes pool, groups, allGroups, users, and multi-pool anyOf preserving order', () => {
    expect(
      readApiAuth({
        apiInstance: makeApi(WaldeAuth.pool(StaffUserPool)),
        pools: twoPools,
        filePath: 'apis/staff.ts',
      }),
    ).toEqual({
      mode: 'required',
      branches: [{ pool: 'staff', rule: 'signed-in', values: [] }],
    });

    const groupsRule = (WaldeAuth.groups as (...n: string[]) => unknown)('editor', 'admin');
    expect(
      readApiAuth({ apiInstance: makeApi(groupsRule), pools: twoPools, filePath: 'apis/g.ts' }),
    ).toEqual({
      mode: 'required',
      branches: [{ pool: 'users', rule: 'groups-any', values: ['editor', 'admin'] }],
    });

    const allGroupsRule = (WaldeAuth.allGroups as (...n: string[]) => unknown)(
      'publisher',
      'editor',
    );
    expect(
      readApiAuth({ apiInstance: makeApi(allGroupsRule), pools: twoPools, filePath: 'apis/ag.ts' }),
    ).toEqual({
      mode: 'required',
      branches: [{ pool: 'users', rule: 'groups-all', values: ['publisher', 'editor'] }],
    });

    expect(
      readApiAuth({
        apiInstance: makeApi(WaldeAuth.users('bob@acme.com', 'alice@acme.com')),
        pools: twoPools,
        filePath: 'apis/u.ts',
      }),
    ).toEqual({
      mode: 'required',
      branches: [{ pool: 'users', rule: 'users', values: ['bob@acme.com', 'alice@acme.com'] }],
    });

    const multi = readApiAuth({
      apiInstance: makeApi(
        WaldeAuth.anyOf(
          WaldeAuth.pool(UsersUserPool),
          WaldeAuth.pool(StaffUserPool).groups('support'),
          WaldeAuth.pool(UsersUserPool).users('ops@acme.com'),
        ),
      ),
      pools: twoPools,
      filePath: 'apis/ticket.ts',
    });
    expect(multi).toEqual({
      mode: 'required',
      branches: [
        { pool: 'users', rule: 'signed-in', values: [] },
        { pool: 'staff', rule: 'groups-any', values: ['support'] },
        { pool: 'users', rule: 'users', values: ['ops@acme.com'] },
      ],
    });
    expect(cloudApiAuthPools(multi)).toEqual(['users', 'staff']);
  });

  it('refuses every invalid rule, naming the handler file and rule broken', () => {
    const file = 'dev/cloud/src/apis/broken.ts';

    // Rule 1: not a rule WaldeAuth builds
    expect(() =>
      readApiAuth({ apiInstance: makeApi({ kind: 'public' }), pools: twoPools, filePath: file }),
    ).toThrow(WaldeConfigurationError);
    expect(() =>
      readApiAuth({ apiInstance: makeApi({ kind: 'public' }), pools: twoPools, filePath: file }),
    ).toThrow(file);

    // Rule 2: non-public rule on project with no user pools
    expect(() =>
      readApiAuth({ apiInstance: makeApi(WaldeAuth.optional()), pools: [], filePath: file }),
    ).toThrow(file);
    expect(() =>
      readApiAuth({
        apiInstance: makeApi(WaldeAuth.users('alice@acme.com')),
        pools: [],
        filePath: file,
      }),
    ).toThrow(file);

    // Rule 3: pool class not defined under user-pools
    expect(() =>
      readApiAuth({
        apiInstance: makeApi(WaldeAuth.pool(UnregisteredUserPool)),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);

    // Rule 4: unknown group name on targeted pool
    expect(() =>
      readApiAuth({
        apiInstance: makeApi((WaldeAuth.groups as (...n: string[]) => unknown)('support')),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);
    expect(() =>
      readApiAuth({
        apiInstance: makeApi(
          (WaldeAuth.pool(StaffUserPool).allGroups as (...n: string[]) => unknown)('admin'),
        ),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);

    // Rule 5: empty list, repeated entry, or empty string
    expect(() =>
      readApiAuth({
        apiInstance: makeApi((WaldeAuth.groups as (...n: string[]) => unknown)()),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);
    expect(() =>
      readApiAuth({
        apiInstance: makeApi((WaldeAuth.groups as (...n: string[]) => unknown)('admin', 'admin')),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);
    expect(() =>
      readApiAuth({
        apiInstance: makeApi((WaldeAuth.users as (...n: string[]) => unknown)('')),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);
    expect(() =>
      readApiAuth({
        apiInstance: makeApi(WaldeAuth.users('a@acme.com', 'a@acme.com')),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);

    // Rule 6: anyOf with fewer than 2 branches or disallowed branch kinds
    expect(() =>
      readApiAuth({
        apiInstance: makeApi(
          (WaldeAuth.anyOf as (...b: unknown[]) => unknown)(WaldeAuth.pool(UsersUserPool)),
        ),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);
    expect(() =>
      readApiAuth({
        apiInstance: makeApi(
          (WaldeAuth.anyOf as (...b: unknown[]) => unknown)(
            WaldeAuth.public(),
            WaldeAuth.pool(UsersUserPool),
          ),
        ),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);
    expect(() =>
      readApiAuth({
        apiInstance: makeApi(
          (WaldeAuth.anyOf as (...b: unknown[]) => unknown)(
            WaldeAuth.optional(),
            WaldeAuth.pool(UsersUserPool),
          ),
        ),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);
    expect(() =>
      readApiAuth({
        apiInstance: makeApi(
          (WaldeAuth.anyOf as (...b: unknown[]) => unknown)(
            WaldeAuth.anyOf(WaldeAuth.pool(UsersUserPool), WaldeAuth.pool(StaffUserPool)),
            WaldeAuth.pool(StaffUserPool),
          ),
        ),
        pools: twoPools,
        filePath: file,
      }),
    ).toThrow(file);
  });

  it('builds the public manifest apis map with mode and deduplicated pools only', () => {
    const manifestApis = buildPublicManifestApis([
      {
        name: 'submit-contact-form',
        auth: PUBLIC_CLOUD_API_AUTH_RULE,
        path: 'forms/contact',
      },
      {
        name: 'get-ticket',
        path: 'get-ticket',
        auth: {
          mode: 'required',
          branches: [
            { pool: 'users', rule: 'signed-in', values: [] },
            { pool: 'staff', rule: 'groups-any', values: ['support'] },
            { pool: 'users', rule: 'users', values: ['vip@acme.com'] },
          ],
        },
      },
    ]);
    expect(manifestApis).toEqual({
      'get-ticket': { mode: 'required', pools: ['users', 'staff'], path: 'get-ticket' },
      'submit-contact-form': { mode: 'public', pools: [], path: 'forms/contact' },
    });
  });
});
