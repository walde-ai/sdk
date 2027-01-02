import { ownCaseOf } from '@/sdk/domain/entities/case/own-case';
import { taskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import { RepeatableSendCount } from '@/sdk/domain/entities/repeatable-send-count';
import { waldeStaffNotAvailable } from '@/sdk/domain/entities/walde-staff-not-available';
import type { RunningStaffNotificationInvocation } from '@/sdk/domain/interactors/walde-staff/run-cloud-staff-notification';
import { getActiveTaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import { getActiveToolContextProvider } from '@/sdk/domain/ports/out/tool-context-provider';

/** One for each context, because one process can run several invocations at once. */
const counts = new WeakMap<object, RepeatableSendCount>();

/**
 * The invocation whose code notifies Walde's staff right now. A tool comes
 * before the task that hosts it, as it has a context of its own, and its call
 * key is what stays the same when the agent makes the same call again.
 */
export function runningStaffNotificationInvocation(): RunningStaffNotificationInvocation {
  const tool = getActiveToolContextProvider().current();
  if (tool !== undefined) {
    const task = taskOfToolCall(tool);
    if (task === null) {
      throw waldeStaffNotAvailable();
    }
    const { id, callKey } = tool.run;
    return { task, executionId: id, eventId: `${id}/${callKey}`, ownCase: ownCaseOf(tool), sends: countOf(tool) };
  }
  const context = getActiveTaskContextProvider().current();
  if (context === undefined) {
    throw waldeStaffNotAvailable();
  }
  const { execution, event } = context;
  return { task: execution.taskName, executionId: execution.id, eventId: event.id, ownCase: ownCaseOf(context), sends: countOf(context) };
}

function countOf(context: object): RepeatableSendCount {
  const count = counts.get(context) ?? new RepeatableSendCount();
  counts.set(context, count);
  return count;
}
