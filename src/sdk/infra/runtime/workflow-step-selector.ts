import type { ISharedInvocationSelector, SharedInvocation } from '@/sdk/domain/ports/in/shared-invocation-selector';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';

import { failedStepResult, isStepInvocation, stepErrorOf } from './workflow-step-invocation-adapter';

/**
 * Chooses the task of a step in a Lambda several tasks share, by the name the
 * engine wrote into the message. A name the Lambda does not hold is answered
 * as `misconfigured`.
 */
export class WorkflowStepSelector implements ISharedInvocationSelector {
  select(rawEvent: unknown, host?: TaskHostContext): SharedInvocation | undefined {
    if (!isStepInvocation(rawEvent)) {
      return undefined;
    }
    const { attemptId, eventId, task } = rawEvent;
    return {
      triggerKind: 'workflow-step',
      taskName: task.name,
      errorId: eventId,
      logFields: { task: task.name },
      complete: (outcome) => failedStepResult({ run: { attemptId, host }, error: stepErrorOf({ outcome }) }),
    };
  }
}
