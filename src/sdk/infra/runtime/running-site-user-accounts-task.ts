import { taskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import { siteUserAccountsNotAvailable } from '@/sdk/domain/entities/site-user-accounts-not-available';
import { getActiveTaskContextProvider } from '@/sdk/domain/ports/out/task-context-provider';
import { getActiveToolContextProvider } from '@/sdk/domain/ports/out/tool-context-provider';

/**
 * The name of the task whose code asks for the linked accounts of a pool user
 * right now. A tool comes before the task that hosts it, as it has a context
 * of its own.
 */
export function runningSiteUserAccountsTask(): string {
  const tool = getActiveToolContextProvider().current();
  const task = tool === undefined ? getActiveTaskContextProvider().current()?.execution.taskName : taskOfToolCall(tool);
  if (task === undefined || task === null) {
    throw siteUserAccountsNotAvailable();
  }
  return task;
}
