import { describe, expect, it } from 'vitest';

import { CallTime } from '../call-time';
import { postToWalde, type WaldeReply } from '../post-to-walde';
import { ENDPOINT, json, network, type Reply, silent, text, unreachable } from './task-call-fixtures';

const open = new AbortController().signal;

async function post(reply: Reply, { signal = open, requestMs = 1_000 } = {}): Promise<{ readonly reply: WaldeReply; readonly sent: ReturnType<typeof network>['sent'] }> {
  const { dependencies, sent } = network([reply], { requestMs });
  return { reply: await postToWalde({ ...dependencies, url: `${ENDPOINT}/v1/task/token`, headers: { 'Walde-Task': 'my-requests' }, body: '{"op":"list"}', signal }), sent };
}

describe('postToWalde', () => {
  it('sends JSON and follows no redirect, because the request holds a credential', async () => {
    const { reply, sent } = await post(json(200, { payload: 1 }));
    expect(reply).toEqual({ kind: 'answered', status: 200, body: { payload: 1 } });
    expect(sent).toMatchObject([{ url: `${ENDPOINT}/v1/task/token`, headers: { 'Content-Type': 'application/json', 'Walde-Task': 'my-requests' }, body: { op: 'list' }, init: { method: 'POST', redirect: 'error' } }]);
  });

  it.each<[string, Reply, WaldeReply]>([
    ['a refusal', json(403, { message: 'case/own-case: No.' }), { kind: 'answered', status: 403, body: { message: 'case/own-case: No.' } }],
    ['a refusal that is no JSON', text(403, '<html>'), { kind: 'answered', status: 403, body: {} }],
    ['a refusal that is no object', json(403, 'no'), { kind: 'answered', status: 403, body: {} }],
    ['a failure', json(503, { message: 'task/identity-unavailable: Try again.' }), { kind: 'unanswered', why: 'it answered 503' }],
    ['an answer that is no JSON', text(200, '{"payload":'), { kind: 'unanswered', why: 'its answer could not be read' }],
    ['a broken connection', unreachable, { kind: 'unanswered', why: 'it could not be reached (ECONNRESET)' }],
    ['a failure with nothing to say', () => { throw 'secret-token'; }, { kind: 'unanswered', why: 'it could not be reached' }],
    ['a failure whose code is a text', () => { throw Object.assign(new Error(), { cause: { code: 'secret-token' } }); }, { kind: 'unanswered', why: 'it could not be reached' }],
  ])('reads %s', async (_, given, expected) => {
    expect((await post(given)).reply).toEqual(expected);
  });

  it('gives a request up when its own time is over, and when the time of the operation is', async () => {
    const late = { kind: 'unanswered', why: 'it did not answer in time' };
    expect((await post(silent, { requestMs: 5 })).reply).toEqual(late);
    expect((await post(silent, { signal: AbortSignal.timeout(5) })).reply).toEqual(late);
  });
});

describe('CallTime', () => {
  it('is shared by all pieces of work, and stands still between them', async () => {
    const clock = { ms: 0 };
    const time = new CallTime({ totalMs: 40, now: () => new Date(clock.ms) });
    const work = async (signal: AbortSignal): Promise<boolean> => {
      clock.ms += 20;
      return signal.aborted;
    };

    expect(await time.spend(work)).toBe(false);
    clock.ms += 1_000;
    await expect(time.spend(async () => { clock.ms += 20; throw new Error('failed'); })).rejects.toThrow('failed');

    // Nothing is left, so the signal fires at once.
    await time.spend(async (signal) => {
      await new Promise((done) => setTimeout(done, 5));
      expect(signal.aborted).toBe(true);
    });
  });
});
