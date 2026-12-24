import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { err, ok } from '@/std';
import type { Result } from '@/std';
import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import { WaldeFeed } from '@/sdk/domain/entities/feed';
import { FeedDefinitionReader } from '@/sdk/domain/entities/feed-definition-reader';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeFeedAccessError, WaldeFeedPublishError } from '@/sdk/domain/errors';
import { PublishFeedMessage } from '@/sdk/domain/interactors/feeds/publish-feed-message';
import type { FeedPublication, IFeedPublisher } from '@/sdk/domain/ports/out/feed-publisher';

class Announcements extends WaldeFeed {
  readonly params = WaldeInput.none();
  readonly message = z.object({ text: z.string().trim() });
  readonly auth = WaldeAuth.public();
}

class RecordingPublisher implements IFeedPublisher {
  readonly publications: FeedPublication[] = [];
  answer: Result<void, WaldeFeedPublishError> = ok(undefined);

  async publish(publication: FeedPublication): Promise<Result<void, WaldeFeedPublishError>> {
    this.publications.push(publication);
    return this.answer;
  }
}

const definition = new FeedDefinitionReader().fromClass(Announcements);
let publisher: RecordingPublisher;

function interactor(permissions: readonly unknown[]): PublishFeedMessage {
  return new PublishFeedMessage({
    publisher,
    grants: WaldeGrantSet.fromPermissions(permissions, 'Announce'),
    now: () => new Date('2026-12-22T10:15:30.123Z'),
    newId: () => '3f0c9d1e-6a0b-4a57-9a35-0f6f7f0d2b11',
  });
}

beforeEach(() => {
  publisher = new RecordingPublisher();
});

describe('PublishFeedMessage', () => {
  it('sends the parsed message with an id and a time, and answers both', async () => {
    const receipt = await interactor([Announcements.grant().publish()]).execute({ definition, params: undefined, message: { text: ' hi ' } });
    expect(receipt.unwrap()).toEqual({ id: '3f0c9d1e-6a0b-4a57-9a35-0f6f7f0d2b11', publishedAt: '2026-12-22T10:15:30.123Z' });
    expect(publisher.publications).toEqual([{
      feed: 'announcements',
      params: {},
      envelope: { v: 1, id: '3f0c9d1e-6a0b-4a57-9a35-0f6f7f0d2b11', publishedAt: '2026-12-22T10:15:30.123Z', message: { text: 'hi' } },
    }]);
  });

  it('throws for a feed the handler holds no grant for, before anything is sent', async () => {
    await expect(interactor([]).execute({ definition, params: undefined, message: { text: 'hi' } })).rejects.toThrow(WaldeFeedAccessError);
    await expect(interactor([]).execute({ definition, params: undefined, message: { text: 'hi' } })).rejects.toThrow('Add Announcements.grant().publish() to its readonly permissions.');
    expect(publisher.publications).toEqual([]);
  });

  it('answers a refused value without sending it', async () => {
    const publish = interactor([Announcements.grant().publish()]);
    expect((await publish.execute({ definition, params: { a: 1 }, message: { text: 'hi' } })).unwrapErr()).toMatchObject({ reason: 'params-invalid' });
    expect((await publish.execute({ definition, params: undefined, message: {} })).unwrapErr()).toMatchObject({ reason: 'message-invalid' });
    expect(publisher.publications).toEqual([]);
  });

  it('answers what the transport answered', async () => {
    publisher.answer = err(new WaldeFeedPublishError('throttled', 'too many', undefined));
    const refused = await interactor([Announcements.grant().publish()]).execute({ definition, params: undefined, message: { text: 'hi' } });
    expect(refused.unwrapErr()).toBeInstanceOf(WaldeFeedPublishError);
  });
});
