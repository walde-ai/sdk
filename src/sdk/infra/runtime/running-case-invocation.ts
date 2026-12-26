import { casesNotAvailable } from '@/sdk/domain/entities/case/cases-not-available';
import { ownCaseOf } from '@/sdk/domain/entities/case/own-case';
import { taskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import type { TaskCaseInvocation } from '@/sdk/domain/ports/out/task-case-repository';
import { getActiveTaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import { getActiveToolContextProvider } from '@/sdk/domain/ports/out/tool-context-provider';

/**
 * The invocation whose code calls right now. One process can run several at
 * once, so it is read from the context of the call. A tool comes before the
 * task that hosts it, because the tool has a context of its own. The gate of
 * the feeds has none, so whoever builds the client of a feed names its task.
 */
export function runningCaseInvocation(taskWithoutContext?: string): TaskCaseInvocation {
  if (taskWithoutContext !== undefined) {
    return { task: taskWithoutContext, ownCase: null, signal: new AbortController().signal };
  }
  const tool = getActiveToolContextProvider().current();
  if (tool !== undefined) {
    const task = taskOfToolCall(tool);
    if (task === null) {
      throw casesNotAvailable();
    }
    return { task, ownCase: ownCaseOf(tool), signal: tool.signal };
  }
  const context = getActiveTaskContextProvider().current();
  if (context === undefined) {
    throw casesNotAvailable();
  }
  return { task: context.execution.taskName, ownCase: ownCaseOf(context), signal: context.signal };
}
