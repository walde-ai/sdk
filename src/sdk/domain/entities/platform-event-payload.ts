import type { WaldeInputIssue, WaldeInputSchema } from './task-input';

/**
 * Schemas of the events that the platform publishes. The SDK does not depend
 * on zod, so these few checks take its place. An issue names the member and
 * what belongs there, and never the value, which a customer may have written.
 * A member that no check knows is accepted and kept: the platform can add one
 * without breaking a task deployed from an earlier push.
 */

type Path = readonly PropertyKey[];

/** Checks one value and answers what is wrong with it. */
export type PayloadCheck<T> = {
  readonly issuesOf: (value: unknown, path: Path) => readonly WaldeInputIssue[];
  /** Ties the check to the type it stands for; never present at run time. */
  readonly checks?: T;
};

const SOUND: readonly WaldeInputIssue[] = Object.freeze([]);

function expected(what: string, path: Path): readonly WaldeInputIssue[] {
  return [{ path, message: `Invalid input: expected ${what}` }];
}

export const TEXT: PayloadCheck<string> = Object.freeze({
  issuesOf: (value: unknown, path: Path) => (typeof value === 'string' ? SOUND : expected('string', path)),
});

export function oneOf<T extends string>(values: readonly T[]): PayloadCheck<T> {
  return Object.freeze({
    issuesOf: (value: unknown, path: Path) => (values.some((allowed) => allowed === value) ? SOUND : expected(`one of ${values.join(', ')}`, path)),
  });
}

/** An object whose names are not known, with a text in each member. */
export const TEXTS: PayloadCheck<Readonly<Record<string, string>>> = Object.freeze({
  issuesOf: (value: unknown, path: Path) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return expected('object', path);
    }
    return Object.entries(value).flatMap(([name, member]) => TEXT.issuesOf(member, [...path, name]));
  },
});

export function nullable<T>(check: PayloadCheck<T>): PayloadCheck<T | null> {
  return Object.freeze({
    issuesOf: (value: unknown, path: Path) => (value === null ? SOUND : check.issuesOf(value, path)),
  });
}

/** An object with every member of `T`: the compiler asks for a check of each. */
export function objectOf<T extends object>(members: { readonly [K in keyof T]-?: PayloadCheck<T[K]> }): PayloadCheck<T> {
  const checks = Object.entries(members) as ReadonlyArray<readonly [string, PayloadCheck<unknown>]>;
  return Object.freeze({
    issuesOf: (value: unknown, path: Path) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return expected('object', path);
      }
      const record = value as Readonly<Record<string, unknown>>;
      return checks.flatMap(([name, check]) => check.issuesOf(record[name], [...path, name]));
    },
  });
}

/** The schema that a task declares as its `inputSchema`. */
export function payloadSchemaOf<T>(check: PayloadCheck<T>): WaldeInputSchema<T> {
  return Object.freeze({
    safeParse: (input: unknown) => {
      const issues = check.issuesOf(input, []);
      return issues.length === 0 ? { success: true, data: input as T } : { success: false, error: { issues } };
    },
  });
}
