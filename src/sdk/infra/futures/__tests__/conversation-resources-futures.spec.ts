import { describe, expect, test, vi } from 'vitest';

import { ConversationResourcesFuture } from '@/sdk/infra/futures/conversation-resources-future';
import { HttpConversationResourcesRepository } from '@/sdk/infra/adapters/repositories/http-conversation-resources-repo';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

/**
 * The container-facing context surface's future/repo pair (spec
 * `issues/2026-11-01-chat-context-04-context-acquisition`, the
 * conversations pair's test shape): the future is pure navigation, the
 * two ops ride the repository one-to-one, and the refusal surfaces the
 * server's honest message.
 */

const admin = {} as WaldeAdmin;

const ADD_PAYLOAD = {
  alreadyPresent: false,
  bundle: {
    type: 'project',
    id: 'proj-1',
    name: 'Acme Site',
    credential: { scheme: 'codecommit-sigv4', secret: '{"accessKeyId":"AKIA"}' },
    credentials: 'AKIA:::SECRET:::TOKEN',
    region: 'us-east-1',
    repositoryUrl: 'https://git-codecommit.us-east-1.amazonaws.com/v1/repos/proj-1',
    branch: 'prod',
    path: '/home/agent/workspace/acme-site',
    accessDescription: 'Project "Acme Site" is loaded.',
  },
};

describe('conversationResources() (spec 04, issues/2026-11-01-chat-context-04-context-acquisition)', () => {
  test('the future refuses direct resolution — call list or add', async () => {
    const future = new ConversationResourcesFuture({
      parent: admin,
      conversationResourcesRepo: {} as HttpConversationResourcesRepository,
    });

    await expect(future.resolve()).rejects.toThrow(/not directly resolvable — call list or add/);
  });

  test('list() rides the repository read one-to-one', async () => {
    const list = vi.fn(async () => [
      { type: 'project' as const, id: 'proj-1', name: 'Acme Site', addedAt: '2026-11-07T00:00:00.000Z', addedBy: 'opener@example.com', primary: true },
    ]);
    const repo = { list, add: vi.fn() } as unknown as HttpConversationResourcesRepository;

    const result = await new ConversationResourcesFuture({ parent: admin, conversationResourcesRepo: repo }).list().resolve();

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value).toEqual([
        { type: 'project', id: 'proj-1', name: 'Acme Site', addedAt: '2026-11-07T00:00:00.000Z', addedBy: 'opener@example.com', primary: true },
      ]);
    }
    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith();
  });

  test('add() posts the ref and answers the flattened bundle with the idempotence flag', async () => {
    const add = vi.fn(async () => ({
      alreadyPresent: ADD_PAYLOAD.alreadyPresent,
      ...ADD_PAYLOAD.bundle,
    }));
    const repo = { list: vi.fn(), add } as unknown as HttpConversationResourcesRepository;

    const result = await new ConversationResourcesFuture({ parent: admin, conversationResourcesRepo: repo })
      .add({ type: 'project', id: 'proj-1' })
      .resolve();

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value).toEqual({
        alreadyPresent: false,
        type: 'project',
        id: 'proj-1',
        name: 'Acme Site',
        credential: { scheme: 'codecommit-sigv4', secret: '{"accessKeyId":"AKIA"}' },
        credentials: 'AKIA:::SECRET:::TOKEN',
        region: 'us-east-1',
        repositoryUrl: 'https://git-codecommit.us-east-1.amazonaws.com/v1/repos/proj-1',
        branch: 'prod',
        path: '/home/agent/workspace/acme-site',
        accessDescription: 'Project "Acme Site" is loaded.',
      });
    }
    expect(add).toHaveBeenCalledWith({ type: 'project', id: 'proj-1' });
  });

  test('add() refuses an empty id locally and surfaces the server\'s honest refusal message', async () => {
    const repo = { list: vi.fn(), add: vi.fn() } as unknown as HttpConversationResourcesRepository;

    const empty = await new ConversationResourcesFuture({ parent: admin, conversationResourcesRepo: repo })
      .add({ type: 'project', id: '' })
      .resolve();
    expect(empty.isErr()).toBe(true);
    if (empty.isErr()) {
      expect(empty.error).toContain('non-empty');
    }

    const refusing = { list: vi.fn(), add: vi.fn(async () => { throw new Error('Unknown resource type "dataset"'); }) } as unknown as HttpConversationResourcesRepository;
    const refused = await new ConversationResourcesFuture({ parent: admin, conversationResourcesRepo: refusing })
      .add({ type: 'project', id: 'proj-1' })
      .resolve();
    expect(refused.isErr()).toBe(true);
    if (refused.isErr()) {
      expect(refused.error).toContain('Unknown resource type');
    }
  });

  test('the HTTP repository rides the two routes with the run-token client', async () => {
    const get = vi.fn(async () => ({ resources: [] }));
    const post = vi.fn(async () => ADD_PAYLOAD);
    const apiClient = { get, post } as never;

    const repo = new HttpConversationResourcesRepository(apiClient as never);

    expect(await repo.list()).toEqual([]);
    expect(get).toHaveBeenCalledWith('/v1/conversation-resources');

    const result = await repo.add({ type: 'project', id: 'proj-1' });
    expect(result.path).toBe('/home/agent/workspace/acme-site');
    expect(post).toHaveBeenCalledWith('/v1/conversation-resources', { type: 'project', id: 'proj-1' });
  });
});
