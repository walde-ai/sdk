import { taskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import { whatsAppNotAvailable } from '@/sdk/domain/entities/whatsapp-not-available';
import { RepeatableSendCount } from '@/sdk/domain/entities/repeatable-send-count';
import type { RunningWhatsAppInvocation } from '@/sdk/domain/interactors/whatsapp/run-cloud-whatsapp-operation';
import { getActiveTaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import { getActiveToolContextProvider } from '@/sdk/domain/ports/out/tool-context-provider';

/** One for each context, because one process can run several invocations at once. */
const counts = new WeakMap<object, RepeatableSendCount>();

/**
 * The invocation whose code sends right now. A tool comes before the task
 * that hosts it, as it has a context of its own, and its call key is what
 * stays the same when the agent makes the same call again.
 */
export function runningWhatsAppInvocation(): RunningWhatsAppInvocation {
  const tool = getActiveToolContextProvider().current();
  if (tool !== undefined) {
    const task = taskOfToolCall(tool);
    if (task === null) {
      throw whatsAppNotAvailable();
    }
    return { task, eventId: `${tool.run.id}/${tool.run.callKey}`, sends: countOf(tool), signal: tool.signal };
  }
  const context = getActiveTaskContextProvider().current();
  if (context === undefined) {
    throw whatsAppNotAvailable();
  }
  return { task: context.execution.taskName, eventId: context.event.id, sends: countOf(context), signal: context.signal };
}

function countOf(context: object): RepeatableSendCount {
  const count = counts.get(context) ?? new RepeatableSendCount();
  counts.set(context, count);
  return count;
}
