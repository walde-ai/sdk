import type { ISharedInvocationSelector, SharedInvocation } from '@/sdk/domain/ports/in/shared-invocation-selector';

import { connectorCallAnswerOf, isConnectorCallEvent } from './connector-call-invocation-adapter';

/**
 * Chooses the tool of a connector call in a Lambda that several tools of one
 * connector share, by the `task` the platform wrote into the payload. A name
 * the Lambda does not hold is answered as `misconfigured`.
 */
export class ConnectorCallSelector implements ISharedInvocationSelector {
  select(rawEvent: unknown): SharedInvocation | undefined {
    if (!isConnectorCallEvent(rawEvent)) {
      return undefined;
    }
    const { task, callId } = rawEvent;
    return {
      triggerKind: 'connector-call',
      taskName: typeof task === 'string' ? task : undefined,
      errorId: typeof callId === 'string' ? callId : '',
      logFields: { task: typeof task === 'string' ? task : '' },
      complete: (outcome) => connectorCallAnswerOf(outcome),
    };
  }
}
