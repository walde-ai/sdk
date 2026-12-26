import { describe, expect, it } from 'vitest';

import { none, some } from '@/std';
import { toWaldeCloudCase } from '@/sdk/domain/entities/grant/walde-cloud-case';
import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import { caseSegmentOf } from '../case-address';
import { caseEventsMembersOf, caseListMembersOf, caseRequesterOf } from '../cloud-case-filters';
import { type CloudCaseUser, caseUserOf, onBehalfOfMember } from '../signed-in-case-user';
import type { CaseRequester, CaseUser, WaldeCase } from '../walde-case';

/** What `this.user()` answers has these two members and more. */
const SIGNED_IN = { id: 'user-7', pool: 'customers', email: 'anna@example.com', emailVerified: true };
const ANNA: CaseUser = { scope: 'pool', pool: 'customers', userId: 'user-7' };
const STAFF: CaseUser = { scope: 'walde', userId: 'u-1' };

describe('a person that cloud code names', () => {
  it.each<[string, CloudCaseUser, CaseUser]>([
    ['the value of this.user()', SIGNED_IN, ANNA],
    ['a user of a pool', ANNA, ANNA],
    ['a Walde user', STAFF, STAFF],
    ['a user with a name to show', { ...ANNA, name: 'Anna' } as CaseUser, ANNA],
  ])('is %s', (_, user, expected) => {
    expect(caseUserOf(user, 'user')).toEqual(expected);
    expect(onBehalfOfMember(user as typeof ANNA)).toEqual({ onBehalfOf: expected });
  });

  it.each([
    ['an optional user with somebody', some(SIGNED_IN)],
    ['an optional user with nobody', none()],
    ['undefined', undefined],
    ['null', null],
    ['an email address', 'anna@example.com'],
    ['a user without an id', { pool: 'customers', id: undefined }],
    ['a user without a pool', { scope: 'pool', userId: 'user-7' }],
    ['somebody outside of Walde', { external: 'anna@example.com' }],
  ])('is refused as %s', (_, user) => {
    const attempt = (): unknown => caseUserOf(user as unknown as CloudCaseUser, 'assignee');
    expect(attempt).toThrow(WaldeUsageError);
    expect(attempt).toThrow('"assignee" must be a user, such as this.user() or { scope, userId }.');
  });

  it('is nobody when a change names none', () => {
    expect(onBehalfOfMember(undefined)).toEqual({});
  });

  it('can be somebody outside of Walde as a requester', () => {
    expect(caseRequesterOf({ external: 'anna@example.com' })).toEqual({ external: 'anna@example.com' });
    expect(caseRequesterOf(SIGNED_IN)).toEqual(ANNA);
  });
});

describe('the filters of cloud code', () => {
  it('are what the platform takes', () => {
    expect(caseListMembersOf({
      status: ['open', 'pending'], category: 'orders', tags: { vip: 'yes' }, workflow: 'refund', assignee: STAFF, requester: SIGNED_IN, limit: 20, cursor: 'c1',
    })).toEqual({
      status: ['open', 'pending'], category: 'orders', tags: { vip: 'yes' }, workflow: 'refund', assignee: STAFF, requester: ANNA, limit: 20, cursor: 'c1',
    });
    expect(caseListMembersOf({})).toEqual({});
    expect(caseEventsMembersOf({ channel: 'worklog', order: 'newest' })).toEqual({ channel: 'worklog', order: 'newest' });
  });

  it.each([
    ['requester', { requester: undefined }],
    ['assignee', { assignee: undefined, requester: SIGNED_IN }],
    ['status', { status: undefined }],
    ['category', { category: undefined }],
    ['workflow', { workflow: undefined }],
    ['tags', { tags: undefined }],
    ['tags.customer', { tags: { customer: undefined as unknown as string } }],
  ])('are refused when %s is undefined, because the list would be longer', (name, params) => {
    const attempt = (): unknown => caseListMembersOf(params);
    expect(attempt).toThrow(WaldeUsageError);
    expect(attempt).toThrow(`The filter "${name}" is undefined, so the answer would hold more than you asked for.`);
  });

  it('are refused for a log too, whose other channel holds the comments of the team', () => {
    expect(() => caseEventsMembersOf({ channel: undefined })).toThrow(WaldeUsageError);
  });

  it('leave the first page to a cursor or a limit that is undefined', () => {
    expect(caseListMembersOf({ requester: SIGNED_IN, cursor: undefined, limit: undefined })).toEqual({ requester: ANNA });
    expect(caseEventsMembersOf({ cursor: undefined, order: undefined })).toEqual({});
  });
});

describe('the address of a case', () => {
  it('is its number in digits, or its id', () => {
    expect(caseSegmentOf({ reference: 1042 })).toBe('1042');
    expect(caseSegmentOf({ id: 'case-1' })).toBe('case-1');
  });

  it.each([{ id: '' }, { id: '.' }, { id: '..' }, { id: undefined }, { reference: 0 }, { reference: '7' }, { id: 'case-1', reference: 7 }, {}])('is refused as %j', (address) => {
    expect(() => caseSegmentOf(address as { readonly id: string })).toThrow(WaldeValidationError);
  });
});

describe('the requester of a case', () => {
  const caseFor = (requester: CaseRequester): WaldeCase => ({ id: 'case-1', reference: 7, requester } as WaldeCase);

  it('is the signed-in user of the same pool with the same id', () => {
    const item = toWaldeCloudCase(caseFor({ kind: 'user', user: ANNA }));
    expect(item.requester.is(SIGNED_IN)).toBe(true);
    expect(item.requester.is({ id: 'user-8', pool: 'customers' })).toBe(false);
    expect(item.requester.is({ id: 'user-7', pool: 'staff' })).toBe(false);
  });

  it.each<[string, CaseRequester]>([
    ['somebody known by the same email address', { kind: 'external', identifier: 'anna@example.com' }],
    ['a Walde user with the same id', { kind: 'user', user: { scope: 'walde', userId: 'user-7' } }],
    ['nobody', { kind: 'none' }],
  ])('is not the signed-in user when it is %s', (_, requester) => {
    expect(toWaldeCloudCase(caseFor(requester)).requester.is(SIGNED_IN)).toBe(false);
  });

  it('is nobody that a handler can compare with an optional user', () => {
    const { requester } = toWaldeCloudCase(caseFor({ kind: 'user', user: ANNA }));
    expect(requester.is(some(SIGNED_IN) as unknown as typeof SIGNED_IN)).toBe(false);
    expect(requester.is(none() as unknown as typeof SIGNED_IN)).toBe(false);
  });

  it('keeps what the case says, also when it is written as JSON', () => {
    const item = caseFor({ kind: 'user', user: ANNA });
    expect(JSON.parse(JSON.stringify(toWaldeCloudCase(item)))).toEqual(item);
  });
});
