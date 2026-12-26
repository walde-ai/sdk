import { spawn } from 'child_process';

/** The lines of the child's standard error that are kept for a report. */
const STDERR_TAIL_LINES = 20;

/**
 * How much of the child's standard error is kept while it runs. Only the
 * tail is ever reported; the cap keeps a chatty module from growing the
 * parent's memory for the whole run.
 */
const STDERR_KEPT_BYTES = 256 * 1024;

/** How long the last error output of an ended child may take to arrive. */
const LAST_OUTPUT_MS = 250;

export interface NodeChildParams {
  readonly nodeExecutablePath: string;
  /** The script and its arguments. */
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
}

export interface NodeChildOutcome {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  /** The last lines of the error output, joined by line breaks. */
  readonly stderrTail: string;
  readonly timedOut: boolean;
}

function tailOf(text: string): string {
  return text.trimEnd().split(/\r?\n/).slice(-STDERR_TAIL_LINES).join('\n');
}

/** Runs project code in a Node process of its own, and kills it at the time limit. */
export function runNodeChild({ nodeExecutablePath, args, cwd, env, timeoutMs }: NodeChildParams): Promise<NodeChildOutcome> {
  return new Promise((resolve, reject): void => {
    const child = spawn(nodeExecutablePath, [...args], { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let timedOut = false;
    // The handle is always cleared when the child exits, so it never keeps
    // the push process alive.
    const timer = setTimeout((): void => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stderr.on('data', (chunk: Buffer): void => {
      stderr = `${stderr}${chunk.toString('utf8')}`.slice(-STDERR_KEPT_BYTES);
    });
    child.on('error', (error: Error): void => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (exitCode, signal): void => {
      clearTimeout(timer);
      const settle = (): void => {
        clearTimeout(lastOutput);
        child.stderr.destroy();
        resolve({ exitCode, signal, stderrTail: tailOf(stderr), timedOut });
      };
      // A program that the child started may hold the error output open for as long as it runs.
      const lastOutput = setTimeout(settle, LAST_OUTPUT_MS);
      child.stderr.once('close', settle);
    });
  });
}
