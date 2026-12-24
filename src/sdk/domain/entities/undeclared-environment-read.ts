import type { EnvironmentEntryKind } from './environment';

/**
 * A read of a configuration entry by a task that does not declare it, found
 * in the source files of the task's bundle. Its Lambda receives the entry
 * only while the task still receives the whole site's configuration.
 */
export interface UndeclaredEnvironmentRead {
  /** The task whose code holds the read. */
  readonly taskName: string;
  /** The kind the call asks for; `variable` for a read of `process.env`. */
  readonly kind: EnvironmentEntryKind;
  /** The entry's name; the empty string when the name is computed. */
  readonly name: string;
  /** Whether the name is computed at run time, so the push cannot tell which entry is read. */
  readonly computed: boolean;
  /** The source file, with forward slashes, relative to the project's root. */
  readonly filePath: string;
  /** The 1-based line of the call. */
  readonly line: number;
  /** Whether the task shares a Lambda: its Lambda then receives only what its tasks declare, from this push on. */
  readonly sharedRuntime: boolean;
}
