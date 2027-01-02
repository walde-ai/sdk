import path from 'path';

import type { EnvironmentEntryKind } from '@/sdk/domain/entities/environment';
import type { UndeclaredEnvironmentRead } from '@/sdk/domain/entities/undeclared-environment-read';
import { maskSourceText, type MaskedSourceText } from '@/sdk/domain/interactors/cloud/mask-source-text';
import type { CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

/** A task or a user pool of the push, with the entries it declares. */
export interface EnvironmentDeclarer {
  readonly name: string;
  readonly environment?: readonly { readonly name: string; readonly kind: EnvironmentEntryKind }[];
}

export interface FindUndeclaredEnvironmentReadsInput {
  /** The bundle of each task, with the source files that contribute to it. */
  readonly bundles: readonly Pick<CloudTaskBundle, 'name' | 'bundle' | 'sourceFilePaths' | 'sharedLambda'>[];
  /** Every task of the push, named as its bundle, and every user pool that declares entries. */
  readonly declarers: readonly EnvironmentDeclarer[];
  /** The directory the findings name their files from. */
  readonly projectRootPath: string;
  /** The tasks that the steps of the project's workflows run. */
  readonly workflowTasks: ReadonlySet<string>;
  /** The tasks that are jobs. */
  readonly jobTasks: ReadonlySet<string>;
}

/** One read in one file, whichever task runs it. */
interface EnvironmentRead {
  readonly kind: EnvironmentEntryKind;
  /** The entry's name, or the empty string for a computed one. */
  readonly name: string;
  readonly source: 'cloud-client' | 'process-env';
  readonly line: number;
}

const MAKE_CLIENT_PATTERN = /(?<![\w$])MakeWaldeCloud\s*\(/g;
/** The identifier a client is assigned to, read backwards from the call: `const cloud: WaldeCloud = await `. */
const ASSIGNED_IDENTIFIER_PATTERN = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*(?::[^=;,(){}]*)?=\s*(?:await\s+)?(?:[A-Za-z_$][\w$]*\s*\.\s*)?$/;
const READ_CALL_PATTERN = /^\s*[?!]?\s*\.\s*(secret|variable)\s*(?:\?\.\s*)?\(/;
const PROCESS_ENV_PATTERN = /(?<![\w$])process\s*\??\.\s*env\s*(?:\??\.\s*([A-Za-z_$][\w$]*)|(?:\?\.\s*)?\[)/g;
const WRITE_PATTERN = /^\s*=(?![=>])/;
const STRING_LITERAL_PATTERN = /^\s*(?:'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`\\$]*)`)\s*([),\]])/;

/** The offset after the parenthesis that closes the one at `openAt`, or `null` when none does. */
function afterClosingParenthesis(codeOnly: string, openAt: number): number | null {
  let depth = 0;
  for (let at = openAt; at < codeOnly.length; at += 1) {
    if (codeOnly[at] === '(') {
      depth += 1;
    } else if (codeOnly[at] === ')') {
      depth -= 1;
      if (depth === 0) {
        return at + 1;
      }
    }
  }
  return null;
}

/** The literal string at `offset`, or `null` when the expression there is not one literal. */
function literalAt(text: MaskedSourceText, offset: number): string | null {
  const match = STRING_LITERAL_PATTERN.exec(text.withoutComments.slice(offset));
  return match === null ? null : (match[1] ?? match[2] ?? match[3]);
}

/** The reads one file makes through a cloud client or `process.env`, in the order of the file. */
function readsOf(source: string): EnvironmentRead[] {
  const text = maskSourceText(source);
  const { codeOnly } = text;
  const found: (Omit<EnvironmentRead, 'line'> & { offset: number })[] = [];

  /** Records the `.secret(` or `.variable(` that follows a client ending at `clientEnd`, reported where the client starts. */
  const recordCallAfter = (clientEnd: number): void => {
    const call = READ_CALL_PATTERN.exec(codeOnly.slice(clientEnd));
    if (call === null) {
      return;
    }
    const argumentAt = clientEnd + call[0].length;
    if (/^\s*\)/.test(codeOnly.slice(argumentAt))) {
      return;
    }
    const methodAt = clientEnd + call[0].indexOf(call[1]);
    found.push({ kind: call[1] as EnvironmentEntryKind, name: literalAt(text, argumentAt) ?? '', source: 'cloud-client', offset: methodAt });
  };

  const clients = new Set<string>();
  for (const match of codeOnly.matchAll(MAKE_CLIENT_PATTERN)) {
    const clientEnd = afterClosingParenthesis(codeOnly, match.index + match[0].length - 1);
    if (clientEnd === null) {
      continue;
    }
    recordCallAfter(clientEnd);
    const assigned = ASSIGNED_IDENTIFIER_PATTERN.exec(codeOnly.slice(0, match.index));
    if (assigned !== null && !/^\s*[?!]?\s*\./.test(codeOnly.slice(clientEnd))) {
      clients.add(assigned[1]);
    }
  }
  for (const client of clients) {
    const identifier = new RegExp(`(?<![\\w$.])${client.replace(/\$/g, '\\$')}(?![\\w$])`, 'g');
    for (const match of codeOnly.matchAll(identifier)) {
      recordCallAfter(match.index + match[0].length);
    }
  }
  for (const match of codeOnly.matchAll(PROCESS_ENV_PATTERN)) {
    const end = match.index + match[0].length;
    const name = match[1] ?? literalAt(text, end);
    const after = match[1] === undefined ? codeOnly.indexOf(']', end) + 1 : end;
    // A computed key of process.env is as likely a name of the runtime's own, so only a literal counts.
    if (name !== null && !WRITE_PATTERN.test(codeOnly.slice(after))) {
      found.push({ kind: 'variable', name, source: 'process-env', offset: match.index });
    }
  }

  return found
    .sort((left, right) => left.offset - right.offset)
    .map(({ offset, ...read }) => ({ ...read, line: source.slice(0, offset).split('\n').length }));
}

/**
 * Finds, in the source files each task's bundle is built from, the reads of
 * configuration the task does not declare: `.secret()` and `.variable()` on a
 * client made by `MakeWaldeCloud()`, and `process.env` for plain variables. A
 * name counts when another task or a user pool declares it; a name nobody
 * declares answers nothing today either.
 *
 * It is a text scan. It does not see a client passed as a parameter or kept
 * on a class, nor a read inside an npm package; the task's own log names
 * those when they happen. A read esbuild removed from the bundle is left out.
 */
export class FindUndeclaredEnvironmentReads {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  /** The findings, sorted by task, then file, then line. A file that cannot be read rejects. */
  async execute(input: FindUndeclaredEnvironmentReadsInput): Promise<UndeclaredEnvironmentRead[]> {
    const declaredNames = new Set<string>();
    const declaredVariables = new Set<string>();
    for (const entry of input.declarers.flatMap((declarer) => declarer.environment ?? [])) {
      declaredNames.add(entry.name);
      if (entry.kind === 'variable') {
        declaredVariables.add(entry.name);
      }
    }

    const readsByFile = new Map<string, EnvironmentRead[]>();
    const findings = new Map<string, UndeclaredEnvironmentRead>();
    for (const bundle of input.bundles) {
      const ownNames = new Set(
        input.declarers.find((declarer) => declarer.name === bundle.name)?.environment?.map((entry) => entry.name) ?? [],
      );
      let bundleText: string | undefined;
      for (const sourceFilePath of bundle.sourceFilePaths) {
        let reads = readsByFile.get(sourceFilePath);
        if (reads === undefined) {
          reads = readsOf(await this.scaffoldingRepo.readFile(sourceFilePath));
          readsByFile.set(sourceFilePath, reads);
        }
        for (const read of reads) {
          const computed = read.name === '';
          if (!computed) {
            const declaredElsewhere = (read.source === 'process-env' ? declaredVariables : declaredNames).has(read.name);
            if (!declaredElsewhere || ownNames.has(read.name)) {
              continue;
            }
            bundleText ??= Buffer.from(await bundle.bundle.read()).toString('utf8');
            if (!bundleText.includes(read.name)) {
              continue;
            }
          }
          const finding = Object.freeze({
            taskName: bundle.name,
            kind: read.kind,
            name: read.name,
            computed,
            filePath: path.relative(input.projectRootPath, sourceFilePath).split(path.sep).join('/'),
            line: read.line,
            sharedRuntime: bundle.sharedLambda,
            runByWorkflow: input.workflowTasks.has(bundle.name),
            runsAsJob: input.jobTasks.has(bundle.name),
          });
          findings.set(JSON.stringify(finding), finding);
        }
      }
    }
    return [...findings.values()].sort((left, right) =>
      compare(left.taskName, right.taskName) || compare(left.filePath, right.filePath) || left.line - right.line);
  }
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
