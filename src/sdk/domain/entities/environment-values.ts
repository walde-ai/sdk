import { none, some } from '@/std';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { IConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';
import type { EnvironmentDeclarationEntry } from './environment';
import { formatIssueList } from './input-issues';

/** What the values of a declared environment are resolved from. */
export interface ResolveEnvironmentValuesInput {
  readonly entries: ReadonlyArray<{ readonly name: string; readonly declaration: EnvironmentDeclarationEntry }>;
  readonly source: IConfigurationSource;
  /** How an error names the declarer, such as `Task sync-crm`. */
  readonly label: string;
  /** The declarer in the details of an error, such as `{ task: 'SyncCrm' }`. */
  readonly owner: Readonly<Record<string, string>>;
}

/**
 * The value of every declared entry by name: checked against its schema, and
 * wrapped in an `Option` when the entry is optional. Throws
 * `WaldeConfigurationError` for a required entry without a value and for a
 * value its schema refuses.
 */
export function resolveEnvironmentValues(input: ResolveEnvironmentValuesInput): Record<string, unknown> {
  const { entries, source, label, owner } = input;
  const values: Record<string, unknown> = {};
  for (const { name, declaration } of entries) {
    const raw = declaration.kind === 'secret' ? source.readSecret(name) : source.readVariable(name);
    if (raw.isNone()) {
      if (declaration.required) {
        const where = source.localFilePath !== undefined
          ? `Add ${name}=... to ${source.localFilePath} (or export it in your shell).`
          : `Set it under Environment in Settings in the hub, or run: walde env set ${name}`;
        throw new WaldeConfigurationError(
          `${label} requires configuration "${name}", which has no value. ${where}`,
          { ...owner, name },
        );
      }
      values[name] = none();
      continue;
    }

    if (declaration.kind === 'variable' && declaration.schema !== undefined) {
      const parsed = declaration.schema.safeParse(raw.value);
      if (!parsed.success) {
        const issues = parsed.error?.issues ?? [];
        throw new WaldeConfigurationError(
          `${label} configuration "${name}" failed validation: ${formatIssueList(issues)}`,
          { ...owner, name },
        );
      }
      values[name] = declaration.required ? parsed.data : some(parsed.data);
    } else {
      values[name] = declaration.required ? raw.value : some(raw.value);
    }
  }
  return values;
}
