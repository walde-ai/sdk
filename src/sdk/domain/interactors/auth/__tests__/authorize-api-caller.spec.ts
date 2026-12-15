import { describe, expect, it } from 'vitest';

import { none } from '@/std';
import type { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import type { CloudApiAuthRule } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { authorizeApiCaller } from '../authorize-api-caller';

function makeUser(overrides: Partial<WaldeUser<string>> = {}): WaldeUser<string> {
  const groups = (overrides.groups ?? []) as readonly never[];
  return Object.freeze({
    id: overrides.id ?? 'sub-1',
    email: overrides.email ?? 'Alice@Acme.com',
    emailVerified: overrides.emailVerified ?? true,
    username: overrides.username ?? 'alice-login',
    name: overrides.name ?? none(),
    groups,
    inGroup: (name: never) => groups.includes(name),
    pool: overrides.pool ?? 'users',
    isFrom: (() => false) as WaldeUser<string>['isFrom'],
    attributes: Object.freeze({}),
  });
}

describe('authorizeApiCaller', () => {
  it('admits signed-in branch only for the matching pool', () => {
    const rule: CloudApiAuthRule = {
      mode: 'required',
      branches: [{ pool: 'users', rule: 'signed-in', values: [] }],
    };
    expect(authorizeApiCaller({ rule, user: makeUser({ pool: 'users' }) })).toEqual({
      allowed: true,
      matchedBranchIndex: 0,
    });
    expect(authorizeApiCaller({ rule, user: makeUser({ pool: 'staff' }) }).allowed).toBe(false);
  });

  it('evaluates groups-any (OR) and groups-all (AND)', () => {
    const anyRule: CloudApiAuthRule = {
      mode: 'required',
      branches: [{ pool: 'users', rule: 'groups-any', values: ['admin', 'editor'] }],
    };
    expect(authorizeApiCaller({ rule: anyRule, user: makeUser({ groups: ['editor'] as never }) }).allowed).toBe(true);
    expect(authorizeApiCaller({ rule: anyRule, user: makeUser({ groups: ['member'] as never }) }).allowed).toBe(false);

    const allRule: CloudApiAuthRule = {
      mode: 'required',
      branches: [{ pool: 'users', rule: 'groups-all', values: ['editor', 'publisher'] }],
    };
    expect(
      authorizeApiCaller({
        rule: allRule,
        user: makeUser({ groups: ['editor', 'publisher', 'member'] as never }),
      }).allowed,
    ).toBe(true);
    expect(
      authorizeApiCaller({ rule: allRule, user: makeUser({ groups: ['editor'] as never }) }).allowed,
    ).toBe(false);
  });

  it('matches users by id, username, or case-insensitive email only when emailVerified is true', () => {
    const byId: CloudApiAuthRule = {
      mode: 'required',
      branches: [{ pool: 'users', rule: 'users', values: ['sub-1'] }],
    };
    expect(authorizeApiCaller({ rule: byId, user: makeUser({ emailVerified: false }) }).allowed).toBe(true);

    const byUsername: CloudApiAuthRule = {
      mode: 'required',
      branches: [{ pool: 'users', rule: 'users', values: ['alice-login'] }],
    };
    expect(authorizeApiCaller({ rule: byUsername, user: makeUser({ emailVerified: false }) }).allowed).toBe(true);

    const byEmail: CloudApiAuthRule = {
      mode: 'required',
      branches: [{ pool: 'users', rule: 'users', values: ['ALICE@acme.com'] }],
    };
    expect(authorizeApiCaller({ rule: byEmail, user: makeUser({ emailVerified: true }) }).allowed).toBe(true);
    expect(authorizeApiCaller({ rule: byEmail, user: makeUser({ emailVerified: false }) }).allowed).toBe(false);
  });

  it('evaluates multi-pool anyOf branches in order and never lets another pool satisfy a branch', () => {
    const rule: CloudApiAuthRule = {
      mode: 'required',
      branches: [
        { pool: 'customers', rule: 'signed-in', values: [] },
        { pool: 'staff', rule: 'groups-any', values: ['support'] },
      ],
    };

    expect(authorizeApiCaller({ rule, user: makeUser({ pool: 'customers' }) })).toEqual({
      allowed: true,
      matchedBranchIndex: 0,
    });
    expect(
      authorizeApiCaller({
        rule,
        user: makeUser({ pool: 'staff', groups: ['support'] as never }),
      }),
    ).toEqual({
      allowed: true,
      matchedBranchIndex: 1,
    });
    expect(
      authorizeApiCaller({
        rule,
        user: makeUser({ pool: 'staff', groups: ['billing'] as never }),
      }).allowed,
    ).toBe(false);
  });
});
