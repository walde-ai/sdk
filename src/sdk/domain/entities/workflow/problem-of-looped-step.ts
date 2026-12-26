/** What decides whether a loop may run a step. */
export interface LoopedStep {
  readonly key: string;
  readonly kind: 'task' | 'agent' | 'callback' | 'human';
  /** Whether its agent talks with a person. */
  readonly hasConversation: boolean;
  /** How a refusal names what the step runs, such as `agent step "review"`. */
  readonly work: string;
}

/**
 * Why a loop cannot run such a step, or null. The items run one after
 * another, so a step that waits for a person or for another system would ask
 * up to 1,000 times in a row.
 */
export function problemOfLoopedStep({ key, kind, hasConversation, work }: LoopedStep): string | null {
  const refusal = `The step "${key}" runs the ${work} in forEach, which accepts tasks and agents that talk with nobody.`;
  switch (kind) {
    case 'task':
      return null;
    case 'agent':
      return hasConversation ? `${refusal} This agent talks with a person: ask about the whole list in one step.` : null;
    case 'callback':
    case 'human':
      return refusal;
  }
}
