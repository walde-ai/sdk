import * as fs from 'fs/promises';

import { validateEnvironmentName } from '@/sdk/domain/entities/environment';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

export interface ParsedDotEnvFile {
  readonly exists: boolean;
  readonly entries: ReadonlyMap<string, string>;
  readonly names: readonly string[];
}

/**
 * Parses `dev/cloud/.env.local`:
 * - One `NAME=value` per line
 * - Blank lines and lines starting with `#` are ignored
 * - A value wrapped in matching single or double quotes loses them
 * - Nothing else is interpreted (no escape sequences, no variable expansion)
 * - A line without `=`, or a name that breaks the environment name rule,
 *   throws `WaldeConfigurationError` naming the file and line number.
 */
export class DotEnvFileParser {
  parse(params: { readonly content: string; readonly filePath: string }): ReadonlyMap<string, string> {
    const result = new Map<string, string>();
    const lines = params.content.split(/\r?\n/);

    for (let index = 0; index < lines.length; index += 1) {
      const lineNumber = index + 1;
      const line = lines[index];
      const trimmed = line.trim();
      if (trimmed === '' || trimmed.startsWith('#')) {
        continue;
      }

      const eqIndex = line.indexOf('=');
      if (eqIndex === -1) {
        throw new WaldeConfigurationError(
          `Invalid line in ${params.filePath}:${lineNumber}: expected NAME=value.`,
          { filePath: params.filePath, lineNumber },
        );
      }

      const name = line.slice(0, eqIndex).trim();
      const nameError = validateEnvironmentName(name);
      if (nameError !== null) {
        throw new WaldeConfigurationError(
          `Invalid entry in ${params.filePath}:${lineNumber}: ${nameError}`,
          { filePath: params.filePath, lineNumber, name },
        );
      }

      let value = line.slice(eqIndex + 1);
      if (
        value.length >= 2 &&
        ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'")))
      ) {
        value = value.slice(1, -1);
      }

      result.set(name, value);
    }

    return result;
  }

  async readFile(filePath: string): Promise<ParsedDotEnvFile> {
    let content: string;
    try {
      content = await fs.readFile(filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return {
          exists: false,
          entries: new Map<string, string>(),
          names: [],
        };
      }
      throw error;
    }

    const entries = this.parse({ content, filePath });
    const names = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return {
      exists: true,
      entries,
      names,
    };
  }
}
