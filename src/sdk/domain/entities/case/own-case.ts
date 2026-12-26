/**
 * The case that a step runs for, by the context of the step's invocation or
 * of one call of its agent's tools. The context itself does not show it,
 * because it is what the SDK tells the platform and no input of a handler.
 */
const ownCases = new WeakMap<object, string>();

export function bindOwnCase(context: object, caseId: string): void {
  ownCases.set(context, caseId);
}

/** The case of the invocation that has this context, or null when it runs for none or nobody said so. */
export function ownCaseOf(context: object): string | null {
  return ownCases.get(context) ?? null;
}
