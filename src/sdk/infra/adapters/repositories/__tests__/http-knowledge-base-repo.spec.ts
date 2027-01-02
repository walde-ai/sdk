import { describe, expect, it, vi } from 'vitest';

import type { ApiClient } from '@/sdk/infra/adapters/api-client';

import { HttpKnowledgeBaseRepository } from '../http-knowledge-base-repo';

const REQUEST = { chatId: 'chat-1', refKey: 'ref-1', tileSide: 1092, overlapPercent: 10, name: 'prices.xlsx', model: 'some/model', sections: [], offset: 0 };
const VIEW = { header: 'The header.', parts: [{ kind: 'text' as const, text: 'Milk' }], sections: [], next: null };

function answering(answer: unknown) {
  const post = vi.fn(async () => answer);
  return { post, repository: new HttpKnowledgeBaseRepository({ post } as unknown as ApiClient) };
}

describe('HttpKnowledgeBaseRepository.viewChatAttachment (#2258)', () => {
  it('says that it reads a view, and gives the view without what marks it', async () => {
    const { post, repository } = answering({ kind: 'view', ...VIEW });
    await expect(repository.viewChatAttachment('project 1', REQUEST)).resolves.toEqual(VIEW);
    expect(post).toHaveBeenCalledWith('/v1/projects/project%201/attachments/split', { ...REQUEST, accepts: ['view'] });
  });

  it('gives nothing for a file that the platform cannot show, which is also the answer of an older one', async () => {
    const { repository } = answering({ kind: 'whole', refKey: 'ref-1', contentType: 'application/zip', downloadUrl: 'https://example.invalid/1' });
    await expect(repository.viewChatAttachment('project-1', REQUEST)).resolves.toBeNull();
  });
});
