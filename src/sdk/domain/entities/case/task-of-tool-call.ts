import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';

/**
 * The name of the task that runs a tool, by the context of the call. The
 * context itself does not show it: a call of the case API names the task,
 * and a tool has no use for it.
 */
const tasks = new WeakMap<WaldeToolContext, string>();

export function bindTaskOfToolCall(context: WaldeToolContext, task: string): void {
  tasks.set(context, task);
}

/** The task that runs the call with this context, or null when nobody said so. */
export function taskOfToolCall(context: WaldeToolContext): string | null {
  return tasks.get(context) ?? null;
}
