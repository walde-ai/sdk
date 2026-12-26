import { describe, expect, it } from 'vitest';

import { USER_POOL_CAPABILITIES } from '../user-pool-grant';
import { ACCESS_CAPABILITY_ORDER, accessSetHash, accessSetOf, canonicalAccessSet, mergeAccessSets } from '../access-set';

const store = (name: string, ...capabilities: string[]) => ({ kind: 'store', name, capabilities });

describe('the access set of a task', () => {
  it('orders permissions by kind then name, capabilities as the manifest does, and secrets by code unit', () => {
    const set = accessSetOf({
      permissions: [
        store('orders', 'write', 'read'),
        { kind: 'ledger', name: 'books', capabilities: ['post', 'read'] },
        store('Zebra', 'read'),
        { kind: 'user-pool', name: 'users', capabilities: ['delete', 'read'] },
      ],
      environment: [{ name: 'b_TOKEN', kind: 'secret' }, { name: 'ERP_TOKEN', kind: 'secret' }, { name: 'ERP_URL', kind: 'variable' }],
    });

    expect(canonicalAccessSet(set)).toBe(
      '{"permissions":[{"kind":"ledger","name":"books","capabilities":["read","post"]},'
      + '{"kind":"store","name":"Zebra","capabilities":["read"]},{"kind":"store","name":"orders","capabilities":["read","write"]},'
      + '{"kind":"user-pool","name":"users","capabilities":["read","delete"]}],"secrets":["ERP_TOKEN","b_TOKEN"]}',
    );
  });

  it('counts a repeated grant and a repeated secret once, joining the capabilities', () => {
    const repeated = accessSetOf({
      permissions: [store('orders', 'write'), store('orders', 'read', 'read')],
      environment: [{ name: 'T', kind: 'secret' }, { name: 'T', kind: 'secret' }],
    });
    expect(repeated).toEqual({ permissions: [store('orders', 'read', 'write')], secrets: ['T'], connectors: [] });
  });

  it('merges the sets of several tasks into what one role must allow', () => {
    const reader = accessSetOf({ permissions: [store('orders', 'read')] });
    const writer = accessSetOf({ permissions: [store('orders', 'write'), store('carts', 'read')], environment: [{ name: 'T', kind: 'secret' }] });
    expect(mergeAccessSets([reader, writer])).toEqual({
      permissions: [store('carts', 'read'), store('orders', 'read', 'write')], secrets: ['T'], connectors: [],
    });
    expect(accessSetHash(mergeAccessSets([reader, writer]))).toBe(accessSetHash(mergeAccessSets([writer, reader])));
  });

  it('has the text {} for a task without any access, with or without an empty connector list', () => {
    expect(canonicalAccessSet(accessSetOf({ permissions: [] }))).toBe('{}');
    expect(accessSetHash(accessSetOf({ permissions: [], connectors: [] }))).toBe('44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a');
  });

  it('keeps the hash of a task without connector permissions, and takes another for one with them', () => {
    const task = { permissions: [store('orders', 'read')] };
    const text = '{"permissions":[{"kind":"store","name":"orders","capabilities":["read"]}]}';
    expect(canonicalAccessSet(accessSetOf({ ...task, connectors: [] }))).toBe(text);
    expect(accessSetHash(accessSetOf(task))).toBe('e6fbe21c775bbf8596801d62a6a291394aab61e1d560231ec2293965537cd228');
    expect(canonicalAccessSet(accessSetOf({ ...task, connectors: ['b', 'a'] }))).toBe(`${text.slice(0, -1)},"connectors":["a","b"]}`);
  });

  it('joins the grants of several tasks on the cases of the site, in the order of their capabilities', () => {
    const cases = (...capabilities: string[]) => accessSetOf({ permissions: [{ kind: 'case', name: 'cases', capabilities }] });
    expect(canonicalAccessSet(mergeAccessSets([cases('runs', 'write'), cases('delete', 'manage'), cases('read')]))).toBe(
      '{"permissions":[{"kind":"case","name":"cases","capabilities":["read","write","manage","runs","delete"]}]}',
    );
    expect(() => cases('purge')).toThrow('does not know the capability "purge" of the grant kind "case"');
  });

  it('refuses a grant kind or a capability it does not know, whose order it could not tell', () => {
    expect(() => accessSetOf({ permissions: [{ kind: 'queue', name: 'jobs', capabilities: ['read'] }] })).toThrow('does not know the grant kind "queue"');
    expect(() => accessSetOf({ permissions: [store('orders', 'drop')] })).toThrow('does not know the capability "drop" of the grant kind "store"');
  });

  it('orders the user pool capabilities as the grants do', () => {
    expect(ACCESS_CAPABILITY_ORDER['user-pool']).toEqual(USER_POOL_CAPABILITIES);
  });
});
