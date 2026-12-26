/** The prefix of the task that runs the chat of a profile. */
export const CHAT_TASK_NAME_PREFIX = 'walde-chat-';

/** The prefix of the task that runs an agent step. */
export const STEP_TASK_NAME_PREFIX = 'walde-step-';

/** The prefixes of the tasks the push builds for agents, which no task file may take. */
export const RESERVED_TASK_NAME_PREFIXES: readonly string[] = Object.freeze([CHAT_TASK_NAME_PREFIX, STEP_TASK_NAME_PREFIX]);

/** The most characters of a profile's name, so that its task's name has at most 60. */
export const MAX_AGENT_PROFILE_NAME_LENGTH = 49;

/** The most characters of an agent step's name, for the same reason. */
export const MAX_AGENT_STEP_NAME_LENGTH = 49;

/** The kind of a task that runs an agent, in the deploy manifest. */
export const AGENT_TASK_KIND = 'agent' as const;

/** The name of the task that runs the chat of a profile: `support-chat` as `walde-chat-support-chat`. */
export function chatTaskNameOf(profileName: string): string {
  return `${CHAT_TASK_NAME_PREFIX}${profileName}`;
}

/** The name of the task that runs an agent step: `classify` as `walde-step-classify`. */
export function stepTaskNameOf(stepName: string): string {
  return `${STEP_TASK_NAME_PREFIX}${stepName}`;
}

/** The name of the agent step that a task runs: `walde-step-classify` as `classify`. */
export function agentStepNameOf(taskName: string): string {
  return taskName.startsWith(STEP_TASK_NAME_PREFIX) ? taskName.slice(STEP_TASK_NAME_PREFIX.length) : taskName;
}

/** Why a task file may not take a name, as the rest of the message after the file; null when it may. */
export function refusedTaskNameReason(taskName: string): string | null {
  if (!RESERVED_TASK_NAME_PREFIXES.some((prefix) => taskName.startsWith(prefix))) {
    return null;
  }
  const prefixes = RESERVED_TASK_NAME_PREFIXES.map((prefix) => `"${prefix}"`).join(' or ');
  return `task names that start with ${prefixes} are reserved to the platform.`;
}
