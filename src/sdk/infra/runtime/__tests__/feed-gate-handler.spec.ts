import { describe, expect, it } from 'vitest';

import type { AdmitFeedSubscriber, FeedAdmission, FeedAdmissionRequest } from '@/sdk/domain/interactors/feeds/admit-feed-subscriber';
import { FeedGateHandler } from '../feed-gate-handler';
import { RecordingTaskLogger } from '../task-testing';

/** The event AppSync sends its Lambda authorizer, as the live proof recorded it. */
function authorizerEvent(operation: string): Record<string, unknown> {
  return {
    authorizationToken: 'the-secret-token',
    requestContext: {
      apiId: 'api-1',
      accountId: '123456789012',
      requestId: 'request-1',
      operation,
      channelNamespaceName: operation === 'EVENT_CONNECT' ? null : 'order-status',
      channel: operation === 'EVENT_CONNECT' ? null : '/order-status/2000000/abc',
    },
    requestHeaders: {},
  };
}

function gate(answer: FeedAdmission | Error): { handler: FeedGateHandler; logger: RecordingTaskLogger; asked: FeedAdmissionRequest[] } {
  const logger = new RecordingTaskLogger();
  const asked: FeedAdmissionRequest[] = [];
  const admission = {
    execute: async (request: FeedAdmissionRequest): Promise<FeedAdmission> => {
      asked.push(request);
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
  } as AdmitFeedSubscriber;
  return { handler: new FeedGateHandler({ admission: () => admission, logger: () => logger }), logger, asked };
}

describe('FeedGateHandler', () => {
  it('maps the event of a connection and of a subscription', async () => {
    const { handler, asked } = gate({ kind: 'admitted', callerId: 'user-1' });
    expect(await handler.handle(authorizerEvent('EVENT_CONNECT'))).toEqual({ isAuthorized: true, ttlOverride: 0 });
    expect(await handler.handle(authorizerEvent('EVENT_SUBSCRIBE'))).toEqual({ isAuthorized: true, ttlOverride: 0 });
    expect(asked).toEqual([
      { operation: 'connect', feed: '', path: '', token: 'the-secret-token' },
      { operation: 'subscribe', feed: 'order-status', path: '/order-status/2000000/abc', token: 'the-secret-token' },
    ]);
  });

  it('reads any other operation, and any other event, as neither', async () => {
    const { handler, asked } = gate({ kind: 'refused', callerId: '', reason: 'operation-refused', detail: '' });
    for (const event of [authorizerEvent('EVENT_PUBLISH'), authorizerEvent('constructor'), {}, null, 'text', { requestContext: 1 }]) {
      expect(await handler.handle(event)).toEqual({ isAuthorized: false, ttlOverride: 0 });
    }
    expect(asked.map((request) => request.operation)).toEqual(Array.from({ length: 6 }, () => 'other'));
  });

  it('logs a refusal and its reason, and never the token', async () => {
    const { handler, logger } = gate({ kind: 'refused', callerId: 'user-1', reason: 'forbidden', detail: 'x' });
    await handler.handle(authorizerEvent('EVENT_SUBSCRIBE'));
    expect(logger.entries()).toEqual([{
      severity: 'INFO',
      message: 'feed.gate.refused',
      fields: { feed: 'order-status', operation: 'subscribe', callerId: 'user-1', reason: 'forbidden' },
    }]);
    expect(JSON.stringify(logger.entries())).not.toContain('the-secret-token');
  });

  it('refuses and logs an error when the decision fails, or cannot even be built', async () => {
    const failing = gate({ kind: 'failed', callerId: 'user-1', error: new Error('the store is down') });
    expect(await failing.handler.handle(authorizerEvent('EVENT_SUBSCRIBE'))).toEqual({ isAuthorized: false, ttlOverride: 0 });
    expect(failing.logger.entries()[0]).toMatchObject({ severity: 'ERROR', message: 'feed.gate.failed', fields: { error: 'the store is down' } });

    const throwing = gate(new Error('no'));
    expect(await throwing.handler.handle(authorizerEvent('EVENT_CONNECT'))).toEqual({ isAuthorized: false, ttlOverride: 0 });

    const logger = new RecordingTaskLogger();
    const broken = new FeedGateHandler({ admission: () => { throw new Error('unreadable feed'); }, logger: () => logger });
    expect(await broken.handle(authorizerEvent('EVENT_CONNECT'))).toEqual({ isAuthorized: false, ttlOverride: 0 });
    expect(logger.entries()[0]).toMatchObject({ severity: 'ERROR', fields: { error: 'unreadable feed' } });
  });
});
