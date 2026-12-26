import { describe, expect, it, vi } from 'vitest';

import { CASE_ERROR_REASONS, WaldeAuthenticationError, WaldeCaseError, WaldeValidationError, WaldeWorkflowError, WORKFLOW_ERROR_REASONS } from '@/sdk/domain/errors';
import { HttpCaseAdminRepository } from '../http-case-admin-repo';

const ADDRESS = { siteId: 'site 1', case: '1042' };

/** A repository whose platform answers every request with `answer`, or fails with it when it is an error. */
function repository(answer: unknown): { readonly cases: HttpCaseAdminRepository; readonly post: ReturnType<typeof vi.fn> } {
  const post = vi.fn(async () => {
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  });
  return { cases: new HttpCaseAdminRepository({ post }), post };
}

describe('HttpCaseAdminRepository', () => {
  it('posts an operation to the route of the site or of the case', async () => {
    const page = { items: [], nextCursor: '' };
    const { cases, post } = repository(page);

    await expect(cases.onSite('site 1', 'list', { status: 'escalated', limit: 50 })).resolves.toEqual(page);
    await cases.onCase(ADDRESS, 'open-file', { fileId: 'file-1' });
    await cases.onCase({ siteId: 'site 1', case: 'a/b' }, 'get', {});

    expect(post.mock.calls).toEqual([
      ['/v1/sites/site%201/cases/operations', { op: 'list', status: 'escalated', limit: 50 }],
      ['/v1/sites/site%201/cases/1042/operations', { op: 'open-file', fileId: 'file-1' }],
      ['/v1/sites/site%201/cases/a%2Fb/operations', { op: 'get' }],
    ]);
  });

  it('passes a cursor on as it is, also an empty one', async () => {
    const { cases, post } = repository({ items: [], nextCursor: '' });

    await cases.onSite('site-1', 'list', { cursor: '' });
    await cases.onSite('site-1', 'list', { cursor: 'c1' });

    expect(post.mock.calls.map(([, body]) => body)).toEqual([
      { op: 'list', cursor: '' },
      { op: 'list', cursor: 'c1' },
    ]);
  });

  it('never lets a member take the place of the operation', async () => {
    const { cases, post } = repository({});

    await cases.onCase(ADDRESS, 'events', { op: 'take' } as object);

    expect(post).toHaveBeenCalledWith(expect.anything(), { op: 'events' });
  });

  it.each(CASE_ERROR_REASONS)('turns a refusal with case/%s into a WaldeCaseError', async (reason) => {
    const { cases } = repository(new WaldeValidationError(`case/${reason}: The sentence: with a colon.`, { statusCode: 409 }));

    const failure = await cases.onCase(ADDRESS, 'take', {}).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(WaldeCaseError);
    expect(failure).toMatchObject({
      reason,
      message: 'The sentence: with a colon.',
      details: { reason, statusCode: 409, serverMessage: `case/${reason}: The sentence: with a colon.` },
    });
  });

  it.each(WORKFLOW_ERROR_REASONS)('turns a refusal with workflow/%s into a WaldeWorkflowError without issues', async (reason) => {
    const { cases } = repository(new WaldeValidationError(`workflow/${reason}: The sentence.`, { statusCode: 409, response: { metadata: {} } }));

    const failure = await cases.onSite('site-1', 'start-execution', { workflow: 'triage', state: {}, requestId: 'request-1' }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(WaldeWorkflowError);
    expect(failure).toMatchObject({ reason, message: 'The sentence.', issues: [], details: { reason, statusCode: 409, serverMessage: `workflow/${reason}: The sentence.` } });
  });

  it('hands on what a state breaks', async () => {
    const issues = [{ path: '/message', message: 'is required' }, { path: '/mesage', message: 'is not declared' }];
    const { cases } = repository(new WaldeValidationError('workflow/invalid-state: It does not fit.', { response: { metadata: { issues } } }));

    await expect(cases.onCase(ADDRESS, 'start-execution', { workflow: 'triage', state: {}, requestId: 'request-1' })).rejects.toMatchObject({ reason: 'invalid-state', issues });
  });

  it.each([
    ['a reason that this version does not know', new WaldeValidationError('case/of-a-later-version: The sentence.')],
    ['a reason of a start that this version does not know', new WaldeValidationError('workflow/paused: It is paused.')],
    ['a refusal about the site', new WaldeValidationError('site/not-found: There is no site "site-1".')],
    ['a missing permission', new WaldeAuthenticationError('You do not have permission to perform home.case.take')],
    ['an error that is not from the platform', new Error('case/busy: not from the platform')],
  ])('leaves %s as it is', async (_name, error) => {
    await expect(repository(error).cases.onSite('site-1', 'people', {})).rejects.toBe(error);
  });
});
