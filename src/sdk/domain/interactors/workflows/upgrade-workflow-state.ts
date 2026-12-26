import {
  MAX_WORKFLOW_UPGRADE_ISSUES, MAX_WORKFLOW_UPGRADE_MESSAGE_CHARS, type WorkflowUpgradeInvocationV1, type WorkflowUpgradeIssueV1,
} from '@/sdk/contracts/workflow-upgrade/v1/workflow-upgrade-v1';
import { formatIssueSentence } from '@/sdk/domain/entities/input-issues';
import { parseWithSchema } from '@/sdk/domain/entities/parse-with-schema';
import type { WaldeInputIssue } from '@/sdk/domain/entities/task-input';
import { thrownText, toError } from '@/sdk/domain/entities/thrown-error';
import type { WaldeWorkflowVersionClass } from '@/sdk/domain/entities/workflow/walde-workflow-version';
import { type UpgradableVersionClass, assertWaldeWorkflowVersionChain } from '@/sdk/domain/entities/workflow/workflow-version-chain';

type State = Readonly<Record<string, unknown>>;

export type WorkflowStateUpgrade =
  | { readonly status: 'upgraded'; readonly state: State }
  | {
      readonly status: 'failed';
      readonly code: 'upgrade-failed' | 'state-invalid';
      /** The class whose `upgrade` was the problem. */
      readonly versionClass: string;
      readonly message: string;
      readonly issues: readonly WorkflowUpgradeIssueV1[];
      /** What `upgrade` threw, for the log of the project; null when it threw nothing. */
      readonly error: Error | null;
    };

type FailedUpgrade = Extract<WorkflowStateUpgrade, { readonly status: 'failed' }>;

/** What the schema of a class makes of a state. */
type ParsedState =
  | { readonly kind: 'valid'; readonly state: State }
  | { readonly kind: 'invalid'; readonly issues: readonly WaldeInputIssue[] }
  | { readonly kind: 'failed'; readonly text: string };

/** On one line, at most 500 characters, and no half of a character that takes two. */
function lineOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const cut = line.slice(0, MAX_WORKFLOW_UPGRADE_MESSAGE_CHARS);
  return cut.length < line.length ? cut.replace(/[\uD800-\uDBFF]$/, '') : cut;
}

function parse({ stateSchema }: WaldeWorkflowVersionClass, state: unknown): ParsedState {
  const parsed = parseWithSchema<unknown>(stateSchema, state);
  switch (parsed.kind) {
    case 'invalid':
      return parsed;
    case 'failed':
      return { kind: 'failed', text: parsed.code === 'schema/async' ? 'the stateSchema has an asynchronous refinement, which no state can be checked with' : parsed.text };
    case 'valid':
      // What a later `upgrade` and the engine see is the JSON of the state, without the members that JSON leaves out.
      return { kind: 'valid', state: JSON.parse(JSON.stringify(parsed.value)) as State };
  }
}

/**
 * Turns a state of an older version class into one of a newer class. It runs
 * every `upgrade` on the way, and the schema of each class parses what the
 * class below returned. The first problem ends the way.
 */
export class UpgradeWorkflowState {
  private readonly chain: readonly WaldeWorkflowVersionClass[];

  /** `classes` are those of the workflow, the newest first. The rules of the chain are checked again, because the push that did was another program. */
  constructor(classes: readonly unknown[]) {
    assertWaldeWorkflowVersionChain(classes);
    this.chain = classes;
  }

  execute({ fromClass, toClass, state }: Pick<WorkflowUpgradeInvocationV1, 'fromClass' | 'toClass' | 'state'>): WorkflowStateUpgrade {
    const from = fromClass === null ? this.chain.length - 1 : this.chain.findIndex(({ version }) => version === fromClass);
    const to = this.chain.findIndex(({ version }) => version === toClass);
    if (from === -1 || to === -1) {
      const unknown = from === -1 ? fromClass! : toClass;
      return this.failed(fromClass ?? toClass, `the function knows no version "${unknown}"`);
    }
    if (to >= from) {
      return this.failed(this.chain[from].version, `the version "${toClass}" is not newer`);
    }
    const stored = parse(this.chain[from], state);
    if (stored.kind !== 'valid') {
      const text = stored.kind === 'failed' ? stored.text : `the state of the run does not fit this version: ${formatIssueSentence(stored.issues)}`;
      return this.failed(this.chain[from].version, text);
    }
    let current = stored.state;
    for (let index = from; index > to; index -= 1) {
      const step = this.upgradeOnce(this.chain[index] as UpgradableVersionClass, this.chain[index - 1], current);
      if (step.status === 'failed') {
        return step;
      }
      current = step.state;
    }
    return { status: 'upgraded', state: current };
  }

  private upgradeOnce(versionClass: UpgradableVersionClass, above: WaldeWorkflowVersionClass, state: State): WorkflowStateUpgrade {
    const { version } = versionClass;
    let returned: unknown;
    try {
      returned = versionClass.upgrade(state);
    } catch (error) {
      return { ...this.failed(version, thrownText(error)), error: toError(error) };
    }
    if (isPromiseLike(returned)) {
      // The answer says what is wrong. Without a listener, a later rejection would end the process before the answer has left.
      returned.then(undefined, () => undefined);
      return this.failed(version, 'upgrade must return the state, not a promise');
    }
    const parsed = parse(above, returned);
    switch (parsed.kind) {
      case 'valid':
        return { status: 'upgraded', state: parsed.state };
      case 'failed':
        return this.failed(version, parsed.text);
      case 'invalid':
        return {
          ...this.failed(version, `the state it returned does not fit the version "${above.version}": ${formatIssueSentence(parsed.issues)}`),
          code: 'state-invalid',
          issues: parsed.issues.slice(0, MAX_WORKFLOW_UPGRADE_ISSUES).map(({ path, message }) => ({
            path: path.map((key) => (typeof key === 'number' ? key : String(key))), rule: lineOf(message),
          })),
        };
    }
  }

  private failed(versionClass: string, message: string): FailedUpgrade {
    return { status: 'failed', code: 'upgrade-failed', versionClass, message: lineOf(message), issues: [], error: null };
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return typeof value === 'object' && value !== null && typeof (value as { readonly then?: unknown }).then === 'function';
}
