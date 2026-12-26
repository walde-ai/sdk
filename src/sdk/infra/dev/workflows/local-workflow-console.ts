import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';
import type { LocalFactOfRun, LocalLogEntry, LocalRefusedStart, LocalRunFact, LocalSummary } from '@/sdk/domain/ports/out/local-engine';

import { printableText } from './printable-text';

const INDENT = ' '.repeat(13);
const TIME = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** The lines of the terminal about workflows: what the project declares when the server starts, and what its runs do after that. */
export class LocalWorkflowConsole {
  constructor(private readonly print: (line: string) => void) {}

  /** Each workflow with the commands that start it, and the cases that the files hold. */
  ready(workflows: readonly CompiledWorkflow[], { summary, casesPath }: { readonly summary: LocalSummary; readonly casesPath: string }): void {
    for (const workflow of workflows) {
      const { name } = workflow;
      const version = summary.workflows.find((declared) => declared.name === name)?.version;
      this.print(`Local workflow: ${name} version ${version} (${stepsOf(workflow)})`);
      const start = `walde workflow start ${name} --local`;
      const rows = [
        ['api', start],
        ...workflow.triggers.map((trigger) =>
          trigger.kind === 'event'
            ? [`event ${trigger.name}`, `walde event emit ${trigger.name} --data '{…}'`]
            : [`${trigger.kind} ${trigger.id}`, `${start} --trigger ${trigger.id}`]),
      ];
      const width = Math.max(...rows.map(([source]) => source.length));
      rows.forEach(([source, command]) => this.print(`  ${source.padEnd(width)}   ${command}`));
    }
    const { caseCount, runCount } = summary;
    this.print(`Local cases: ${counted(caseCount, 'case')}, ${counted(runCount, 'run')} in progress (${casesPath})`);
  }

  tell({ caseReference, workflow, fact }: LocalFactOfRun): void {
    const [first, ...rest] = linesOf(fact, caseReference);
    this.print(`[workflow] #${caseReference} ${workflow}  ${first}`);
    rest.forEach((line) => this.print(`${INDENT}${line}`));
  }

  tellRefusedStart({ workflow, triggerId, message }: LocalRefusedStart): void {
    this.print(`[workflow] ${workflow} was not started by ${triggerId}: ${printableText(message)}`);
  }

  /** The log of the engine. The facts say what happens to a run, so only what should never happen is printed. */
  log({ level, message, fields }: LocalLogEntry): void {
    if (level === 'error') {
      const { error } = fields;
      this.print(`[workflow] ${message}${error === undefined ? '' : `: ${printableText(error instanceof Error ? error.message : String(error))}`}`);
    }
  }
}

function linesOf(fact: LocalRunFact, caseReference: number): readonly string[] {
  switch (fact.kind) {
    case 'started':
      return [startedBy(fact)];
    case 'step-succeeded':
      return [`${fact.step} succeeded in ${durationOf(fact.durationMs)}${fact.attempt === 1 ? '' : ` (attempt ${fact.attempt})`}`];
    case 'step-failed': {
      const next = fact.retryInMs === null ? '' : ` Attempt ${fact.attempt + 1} in ${durationOf(fact.retryInMs)}`;
      return [`${fact.step} failed: ${sentenceOf(fact.message)}${next}`];
    }
    case 'waits-for-time':
      return [`${fact.step} waits${until(fact.until)}`, `Skip the wait: walde workflow skip ${caseReference}`];
    case 'waits-for-callback':
      return [
        `${fact.step} waits for a callback${until(fact.until)}`,
        ...(fact.url === null ? [] : [`Answer it: curl -X POST -H 'Content-Type: application/json' -d '{…}' ${fact.url}`]),
      ];
    case 'asks': {
      const [choice] = fact.choices;
      const labels = fact.choices.map(({ label }) => printableText(label));
      return [
        `${fact.step} asks ${printableText(fact.person)}: ${printableText(fact.text)}`,
        choice === undefined
          ? `Answer it: walde workflow answer ${caseReference} "…"`
          : `Answer it: walde workflow answer ${caseReference} "${labels[0]}"   (choices: ${labels.join(', ')})`,
      ];
    }
    case 'agent-asks':
      return [
        `${fact.step} waits for you, because no agent runs locally: ${printableText(fact.goal)}`,
        `Its input: ${printableText(JSON.stringify(fact.input))}`,
        `Answer it with the output of the step: walde workflow answer ${caseReference} '{…}'`,
      ];
    case 'question-closed':
      return [`The question to ${printableText(fact.person)} is closed`];
    case 'repeated':
      return [`${fact.step} starts again after the restart`];
    case 'paused':
    case 'resumed':
    case 'restored':
    case 'cancelled':
      return [fact.kind];
    case 'request-changed':
      return ['begins again with the changed request'];
    case 'moved-to-version':
      return [`goes on with version ${fact.version}`];
    case 'kept-version':
      return [`keeps version ${fact.version}: ${printableText(fact.reason)}`];
    case 'ended':
      return [fact.escalation === null ? 'ended' : `ended and escalated the case: ${printableText(fact.escalation)}`];
    case 'failed':
      return [`failed: ${printableText(fact.message)}`];
    case 'stands-still':
      return [`stands still until the next start of walde dev: ${printableText(fact.message)}`];
  }
}

function startedBy({ source, trigger }: Extract<LocalRunFact, { readonly kind: 'started' }>): string {
  return source === 'api' ? 'started through the API' : `started by the ${source === 'whatsapp' ? 'WhatsApp command' : source} ${trigger ?? ''}`.trimEnd();
}

function until(at: string | null): string {
  return at === null ? '' : ` until ${TIME.format(new Date(at))}`;
}

function durationOf(ms: number): string {
  if (ms < 1_000) {
    return `${ms} ms`;
  }
  const seconds = ms / 1_000;
  return seconds < 60 ? `${Number(seconds.toFixed(1))} s` : `${Math.floor(seconds / 60)} min ${Math.floor(seconds % 60)} s`;
}

function sentenceOf(message: string): string {
  const text = printableText(message);
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function stepsOf({ steps }: CompiledWorkflow): string {
  return counted(steps.length, 'step');
}

function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
