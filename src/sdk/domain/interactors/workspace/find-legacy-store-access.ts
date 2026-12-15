import * as path from 'path';

import { Result, err, ok } from '@/std';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

const CLOUD_SRC_RELATIVE_PATH = 'dev/cloud/src';
const STORES_RELATIVE_PREFIX = 'dev/cloud/src/stores/';
const APIS_RELATIVE_PREFIX = 'dev/cloud/src/apis/';
const TASKS_RELATIVE_PREFIX = 'dev/cloud/src/tasks/';

const RULE_STORE_ACCESS_SETTING_INSTRUCTION =
  'delete this line: a store no longer has read or write settings; each handler grants its access in readonly permissions';
const RULE_STORES_FALLBACK_INSTRUCTION =
  'rewrite each UseStore(<Store>, UseStore.<ACCESS>) entry as <Store>.grant() with .read(), .write() or both, in readonly permissions';
const RULE_MAKE_WALDE_CLOUD_STORE_INSTRUCTION =
  'use this.cloud().store(...) inside the handler and grant the store in readonly permissions; a helper takes the client as a WaldeCloud parameter';
const RULE_IMPORT_USE_STORE_INSTRUCTION = 'remove UseStore from this import';

const STORE_SETTING_PATTERN = /^\s*(?:(?:public|protected|private)\s+)?static\s+readonly\s+(?:read|write)\b/;
const API_STORES_MEMBER_PATTERN = /^\s*(?:(?:public|protected|private)\s+)?readonly\s+stores\s*(?::[^=]+)?=/;
const MAKE_WALDE_CLOUD_STORE_PATTERN = /MakeWaldeCloud\s*\(\s*\)\s*\.store\s*\(/;
const SINGLE_LINE_IMPORT_USE_STORE_PATTERN = /^\s*import\b.*\bUseStore\b/;
const MULTILINE_IMPORT_START_PATTERN = /^\s*import\s+(?:type\s+)?\{/;
const USE_STORE_WORD_PATTERN = /\bUseStore\b/;
const USE_STORE_CALL_PATTERN = /^UseStore\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*,\s*UseStore\.(READ|WRITE|READ_WRITE)\s*\)$/;

export interface FindLegacyStoreAccessParams {
  /** Absolute path to the workspace root (the folder containing walde.json). */
  readonly targetPath: string;
}

export interface LegacyStoreAccessFinding {
  /** Forward-slash path relative to the workspace root. */
  readonly filePath: string;
  /** 1-based line number of the offending declaration or call. */
  readonly line: number;
  /** Actionable rewrite instruction. */
  readonly instruction: string;
}

function toPosixRelativePath(workspaceRoot: string, absoluteFilePath: string): string {
  return path.relative(workspaceRoot, absoluteFilePath).split(path.sep).join('/');
}

function isDirectCloudDirectoryFile(relativePath: string, prefix: string): boolean {
  if (!relativePath.startsWith(prefix)) {
    return false;
  }
  const rest = relativePath.slice(prefix.length);
  return !rest.includes('/') && rest.endsWith('.ts') && rest !== 'index.ts';
}

function isCommentLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
}

function stripLineComment(line: string): string {
  const index = line.indexOf('//');
  return index === -1 ? line : line.slice(0, index);
}

function accessConstantToGrantCall(access: string): string {
  if (access === 'READ') {
    return '.read()';
  }
  if (access === 'WRITE') {
    return '.write()';
  }
  if (access === 'READ_WRITE') {
    return '.read().write()';
  }
  throw new Error(`Unexpected legacy UseStore access constant: ${access}`);
}

/**
 * Extracts the array literal contents from a `readonly stores = [...]` member
 * starting at `startLineIndex`, spanning through the closing `]` line, and
 * converts every `UseStore(<Class>, UseStore.<ACCESS>)` entry into a grant.
 * Returns null if the array is unclosed, empty, or contains any other entry.
 */
function buildReplacementForStoresMember(lines: readonly string[], startLineIndex: number): string | null {
  const firstLine = stripLineComment(lines[startLineIndex]);
  const equalsIndex = firstLine.indexOf('=');
  if (equalsIndex === -1) {
    return null;
  }

  let openBracketFound = false;
  let depth = 0;
  let inner = '';

  for (let lineIndex = startLineIndex; lineIndex < lines.length; lineIndex += 1) {
    const raw = stripLineComment(lines[lineIndex]);
    const segment = lineIndex === startLineIndex ? raw.slice(equalsIndex + 1) : raw;

    for (let charIndex = 0; charIndex < segment.length; charIndex += 1) {
      const ch = segment[charIndex];
      if (!openBracketFound) {
        if (ch === '[') {
          openBracketFound = true;
          depth = 1;
        }
        continue;
      }

      if (ch === '[') {
        depth += 1;
        inner += ch;
      } else if (ch === ']') {
        depth -= 1;
        if (depth === 0) {
          return translateStoresArrayBody(inner);
        }
        inner += ch;
      } else {
        inner += ch;
      }
    }

    if (openBracketFound) {
      inner += '\n';
    }
  }

  return null;
}

function translateStoresArrayBody(rawInner: string): string | null {
  const withoutBlockComments = rawInner.replace(/\/\*[\s\S]*?\*\//g, '').trim();
  if (withoutBlockComments.length === 0) {
    return null;
  }

  // Split top-level comma-separated entries respecting nested parentheses.
  const parts: string[] = [];
  let current = '';
  let parenDepth = 0;
  for (let i = 0; i < withoutBlockComments.length; i += 1) {
    const ch = withoutBlockComments[i];
    if (ch === '(') {
      parenDepth += 1;
      current += ch;
    } else if (ch === ')') {
      parenDepth -= 1;
      current += ch;
    } else if (ch === ',' && parenDepth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (parenDepth !== 0) {
    return null;
  }
  const trailing = current.trim();
  if (trailing.length > 0) {
    parts.push(trailing);
  }

  if (parts.length === 0) {
    return null;
  }

  const grants: string[] = [];
  for (const part of parts) {
    const match = USE_STORE_CALL_PATTERN.exec(part);
    if (match === null) {
      return null;
    }
    const storeClass = match[1];
    const access = match[2];
    grants.push(`${storeClass}.grant()${accessConstantToGrantCall(access)}`);
  }

  return `replace the stores member with: readonly permissions = [${grants.join(', ')}];`;
}

function scanFileContent(relativePath: string, content: string): LegacyStoreAccessFinding[] {
  const findings: LegacyStoreAccessFinding[] = [];
  const lines = content.split(/\r?\n/);
  const isStoreFile = isDirectCloudDirectoryFile(relativePath, STORES_RELATIVE_PREFIX);
  // A task file of either directory may still carry the `stores` member.
  const isApiFile =
    isDirectCloudDirectoryFile(relativePath, APIS_RELATIVE_PREFIX) ||
    isDirectCloudDirectoryFile(relativePath, TASKS_RELATIVE_PREFIX);

  let inMultilineImport = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;

    if (isCommentLine(line)) {
      continue;
    }

    const codeOnly = stripLineComment(line);

    // Rule 1: static readonly read / write in store files
    if (isStoreFile && STORE_SETTING_PATTERN.test(codeOnly)) {
      findings.push(
        Object.freeze({
          filePath: relativePath,
          line: lineNumber,
          instruction: RULE_STORE_ACCESS_SETTING_INSTRUCTION,
        }),
      );
    }

    // Rule 2: readonly stores = [...] in API files
    if (isApiFile && API_STORES_MEMBER_PATTERN.test(codeOnly)) {
      const replacement = buildReplacementForStoresMember(lines, index);
      findings.push(
        Object.freeze({
          filePath: relativePath,
          line: lineNumber,
          instruction: replacement ?? RULE_STORES_FALLBACK_INSTRUCTION,
        }),
      );
    }

    // Rule 3: MakeWaldeCloud().store( in any .ts file under dev/cloud/src
    if (MAKE_WALDE_CLOUD_STORE_PATTERN.test(codeOnly)) {
      findings.push(
        Object.freeze({
          filePath: relativePath,
          line: lineNumber,
          instruction: RULE_MAKE_WALDE_CLOUD_STORE_INSTRUCTION,
        }),
      );
    }

    // Rule 4: importing UseStore in any .ts file under dev/cloud/src
    if (inMultilineImport) {
      if (USE_STORE_WORD_PATTERN.test(codeOnly)) {
        findings.push(
          Object.freeze({
            filePath: relativePath,
            line: lineNumber,
            instruction: RULE_IMPORT_USE_STORE_INSTRUCTION,
          }),
        );
      }
      if (codeOnly.includes('}')) {
        inMultilineImport = false;
      }
    } else if (SINGLE_LINE_IMPORT_USE_STORE_PATTERN.test(codeOnly)) {
      findings.push(
        Object.freeze({
          filePath: relativePath,
          line: lineNumber,
          instruction: RULE_IMPORT_USE_STORE_INSTRUCTION,
        }),
      );
      if (MULTILINE_IMPORT_START_PATTERN.test(codeOnly) && !codeOnly.includes('}')) {
        inMultilineImport = true;
      }
    } else if (MULTILINE_IMPORT_START_PATTERN.test(codeOnly) && !codeOnly.includes('}')) {
      inMultilineImport = true;
    }
  }

  return findings;
}

/**
 * Pure text scan over `dev/cloud/src` that finds code still using the removed
 * store access surface (`static readonly read`/`write`, `readonly stores`,
 * `MakeWaldeCloud().store(...)`, and `UseStore` imports) and returns
 * actionable file:line rewrite instructions without evaluating any module.
 */
export class FindLegacyStoreAccess {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute(params: FindLegacyStoreAccessParams): Promise<Result<LegacyStoreAccessFinding[], string>> {
    try {
      const cloudSrcDirectory = path.join(params.targetPath, CLOUD_SRC_RELATIVE_PATH);
      const files = await this.scaffoldingRepo.listFiles(cloudSrcDirectory);
      const tsFiles = files
        .filter((filePath): boolean => filePath.endsWith('.ts'))
        .map((absolutePath) => ({
          absolutePath,
          relativePath: toPosixRelativePath(params.targetPath, absolutePath),
        }))
        .sort((left, right): number =>
          left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
        );

      const findings: LegacyStoreAccessFinding[] = [];
      for (const file of tsFiles) {
        const content = await this.scaffoldingRepo.readFile(file.absolutePath);
        findings.push(...scanFileContent(file.relativePath, content));
      }

      return ok(findings);
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scan cloud source for legacy store access');
    }
  }
}
