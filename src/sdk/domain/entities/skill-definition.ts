import type { WaldeSkillClass, WaldeSkillFile } from './skill';

/** A skill as data: everything an agent's bundle needs to offer it to a model. */
export interface SkillDefinition {
  /** The name of the skill's file without its extension, which the model loads it by. */
  readonly name: string;
  readonly skillClass: WaldeSkillClass;
  /** The line by which the model decides to load the skill. */
  readonly description: string;
  /** The instructions: `SKILL.md` without its header. */
  readonly text: string;
  readonly files: readonly WaldeSkillFile[];
  /** The names the model sees for the skill's tools, in the order the class lists them. */
  readonly toolNames: readonly string[];
}
