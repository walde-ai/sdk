import type { CompiledWorkflow } from './compiled-workflow';

/** A WhatsApp command that two workflows of a project declare. */
export interface SharedCommand {
  readonly command: string;
  /** The names of the two, in the order of the list. */
  readonly workflows: readonly [string, string];
  /** What to tell the developer, as a whole sentence. */
  readonly problem: string;
}

/** The first command that a second workflow declares too, or null. A command names one workflow of the site. */
export function findSharedCommand(workflows: readonly CompiledWorkflow[]): SharedCommand | null {
  const workflowOf = new Map<string, string>();
  for (const { name, triggers } of workflows) {
    for (const { id } of triggers.filter(({ kind }) => kind === 'whatsapp')) {
      const first = workflowOf.get(id);
      if (first !== undefined) {
        return { command: id, workflows: [first, name], problem: `The workflows "${first}" and "${name}" both declare the WhatsApp command "/${id}".` };
      }
      workflowOf.set(id, name);
    }
  }
  return null;
}
