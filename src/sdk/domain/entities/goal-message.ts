/** The first message of an agent step's run: the goal, and the input as JSON without white space, which the model would be paid to read. */
export function composeGoalMessage(goal: string, input: unknown): string {
  return `Goal:\n${goal}\n\nInput:\n${JSON.stringify(input)}`;
}
