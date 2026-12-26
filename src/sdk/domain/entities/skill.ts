import type { WaldePlatformTool } from './inbox';
import type { WaldeToolClass } from './tool';

/** A longer text of a skill, which the model opens as `<name>.md` when the instructions send it there. */
export interface WaldeSkillFile {
  /** 1 to 60 lowercase letters, digits, or inner dashes, without the extension. */
  readonly name: string;
  /** 1 to 100,000 characters. */
  readonly text: string;
}

const NO_TOOLS: readonly never[] = Object.freeze([]);
const NO_FILES: readonly never[] = Object.freeze([]);

/**
 * The base class of a skill: the instructions of one ability of an agent,
 * the tools that go with it, and any longer explanations. The class is one
 * file of `dev/cloud/src/skills`, and the instructions are the `SKILL.md` in
 * the folder of the same name. The model sees the skill's name and its
 * description, and loads the rest when it needs it.
 *
 * A skill has no permission of its own: the grants come from its tools. The
 * class is browser-safe.
 */
export abstract class WaldeSkill {
  /** The tools an agent gains with the skill, from the start of a run, loaded or not. Defaults to none. */
  readonly tools: readonly (WaldeToolClass | WaldePlatformTool)[] = NO_TOOLS;

  /** The texts the instructions refer to, beside `SKILL.md`. Defaults to none. */
  readonly files: readonly WaldeSkillFile[] = NO_FILES;
}

/** The class of a concrete skill, which the platform creates without arguments. */
export type WaldeSkillClass = new () => WaldeSkill;

/** Whether a value is a class that extends `WaldeSkill`. */
export function isWaldeSkillClass(value: unknown): value is WaldeSkillClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeSkill;
}
