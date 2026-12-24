import { inspect } from 'node:util';

import { describe, expect, it } from 'vitest';

import { WaldeRawRequest, rawRequestRefusal } from '../raw-request';
import { WaldeInput } from '../task-input';

const request = (body: Uint8Array = new TextEncoder().encode('secret-body é')): WaldeRawRequest => new WaldeRawRequest({
  method: 'POST',
  path: '/_walde/api/hook',
  query: 'token=secret-query',
  headers: { 'X-Hub-Signature-256': 'secret-signature', Accept: 'a', accept: 'b', Cookie: 'session=1' },
  body,
});

describe('WaldeRawRequest', () => {
  it('answers a header in any letter case, and none for one that is absent', () => {
    for (const name of ['x-hub-signature-256', 'X-Hub-Signature-256', 'X-HUB-SIGNATURE-256']) {
      const header = request().header(name);
      expect(header.isSome() && header.value).toBe('secret-signature');
    }
    for (const name of ['x-other', 'constructor', '__proto__', 'cookie']) {
      expect(request().header(name).isNone()).toBe(true);
    }
  });

  it('names the headers in lower case, joins a repeated one, and freezes them', () => {
    expect(request().headers).toEqual({ 'x-hub-signature-256': 'secret-signature', accept: 'a,b' });
    expect(Object.isFrozen(request().headers)).toBe(true);
  });

  it('keeps the exact bytes, in memory of its own', () => {
    const bytes = new Uint8Array([0xff, 0x00, 0x0a]);
    const kept = request(bytes);
    bytes[0] = 1;
    expect([...kept.body]).toEqual([0xff, 0x00, 0x0a]);
    expect(kept.body.buffer.byteLength).toBe(3);
  });

  it('decodes the body as UTF-8', () => {
    expect(request().text()).toBe('secret-body é');
  });

  it('writes no payload, header or query string when it is logged whole', () => {
    expect(JSON.parse(JSON.stringify({ request: request() }))).toEqual({ request: { method: 'POST', path: '/_walde/api/hook', bodyBytes: 14 } });
    expect(inspect(request(), { depth: null, showHidden: true })).not.toContain('secret');
    expect({ ...request() }).toEqual({});
  });
});

describe('rawRequestRefusal', () => {
  const raw = { inputSchema: WaldeInput.rawRequest() };
  const file = 'dev/cloud/src/tasks/hook.ts';

  it('allows a public API, and says nothing of another input', () => {
    expect(rawRequestRefusal({ instance: raw, kind: 'api', auth: { mode: 'public' }, file })).toBeNull();
    expect(rawRequestRefusal({ instance: { inputSchema: WaldeInput.unknown() }, kind: 'task', auth: { mode: 'required' }, file })).toBeNull();
    expect(rawRequestRefusal({ instance: undefined, kind: 'task', auth: { mode: 'public' }, file })).toBeNull();
  });

  it('refuses an API for signed-in users', () => {
    for (const mode of ['required', 'optional'] as const) {
      expect(rawRequestRefusal({ instance: raw, kind: 'api', auth: { mode }, file })).toBe(
        'The task file "dev/cloud/src/tasks/hook.ts" declares WaldeInput.rawRequest(), but its auth rule is for signed-in users. A raw request is for callers outside Walde: declare readonly auth = WaldeAuth.public().',
      );
    }
  });

  it('refuses a plain task', () => {
    expect(rawRequestRefusal({ instance: raw, kind: 'task', auth: { mode: 'public' }, file })).toBe(
      'The task file "dev/cloud/src/tasks/hook.ts" declares WaldeInput.rawRequest(), but it is not a Cloud API. Only a WaldeApi receives a raw request.',
    );
  });
});
