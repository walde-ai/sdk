import { taskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import { runUsageNotAvailable } from '@/sdk/domain/entities/run-usage-not-available';
import type { RunUsageInvocation } from '@/sdk/domain/ports/out/run-usage-gateway';
import { getActiveTaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import { getActiveToolContextProvider } from '@/sdk/domain/ports/out/tool-context-provider';

/** The invocation whose code reads usage right now. A tool comes before the task that hosts it, as it has a context of its own. */
export function runningRunUsageInvocation(): RunUsageInvocation {
  const tool = getActiveToolContextProvider().current();
  const task = tool === undefined ? getActiveTaskContextProvider().current()?.execution.taskName : taskOfToolCall(tool);
  if (task === undefined || task === null) {
    throw runUsageNotAvailable();
  }
  return { task };
}
