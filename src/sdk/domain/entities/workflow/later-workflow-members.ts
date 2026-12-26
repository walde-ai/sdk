import type { WorkflowSource } from './workflow-source';

/** The refusal of a workflow that uses what the CLI does not know. `use` is the start of the sentence. */
export function unknownToCli(use: string): string {
  return `${use}, which this version of the Walde CLI does not know. Update the CLI and push again.`;
}

/** Something a workflow can declare that a CLI from before it cannot compile. */
interface LaterMember {
  /** The first version of a definition that holds it. */
  readonly since: string;
  /** Where the workflow uses it, as the start of a sentence, or null when it does not. */
  readonly useIn: (source: WorkflowSource) => string | null;
}

/**
 * Such a CLI leaves the member out without a word, or takes it for something
 * else, so the SDK of the project has to refuse it. A new member of
 * `WorkflowSource` that changes what a workflow does gets an entry here. The
 * version classes have none: such a CLI passes no exports of the versions file.
 */
const LATER_MEMBERS: readonly LaterMember[] = [
  {
    since: '2026-12-29',
    useIn: ({ steps }) => {
      const step = steps.find((candidate) => 'timeout' in candidate || 'retry' in candidate);
      return step === undefined ? null : `The step "${step.key}" uses .timeout(...) or .retry(...)`;
    },
  },
  {
    since: '2026-12-29',
    useIn: ({ rows }) => (rows.some(({ on }) => on !== 'success') ? 'The workflow uses onFailure() or onTimeout()' : null),
  },
  {
    since: '2026-12-30',
    useIn: ({ triggers = [] }) => (triggers.length > 0 ? 'The workflow declares triggers' : null),
  },
  {
    since: '2026-12-30',
    useIn: ({ opening = {} }) => (Object.keys(opening).length > 0 ? 'The workflow declares an opening' : null),
  },
  {
    since: '2027-01-01',
    useIn: ({ steps }) => {
      const step = steps.find((candidate) => 'hasConversation' in candidate);
      return step === undefined ? null : `The agent of the step "${step.key}" talks with a person`;
    },
  },
  {
    since: '2027-01-02',
    useIn: ({ triggers = [] }) => (triggers.some(({ kind }) => kind === 'whatsapp') ? 'The workflow uses WaldeTrigger.whatsapp(...)' : null),
  },
  {
    since: '2027-01-03',
    useIn: ({ steps }) => {
      const step = steps.find(({ kind }) => kind === 'callback');
      return step === undefined ? null : `The step "${step.key}" is a callback step`;
    },
  },
  {
    since: '2027-01-04',
    useIn: ({ steps }) => {
      const step = steps.find((candidate) => 'loop' in candidate);
      return step === undefined ? null : `The step "${step.key}" uses WaldeStep.forEach(...)`;
    },
  },
  {
    since: '2027-01-05',
    useIn: ({ steps }) => {
      const step = steps.find(({ kind }) => kind === 'wait');
      return step === undefined ? null : `The step "${step.key}" is a wait`;
    },
  },
  {
    since: '2027-01-07',
    useIn: ({ upgradePolicy }) => (upgradePolicy === 'UPGRADE_BY_NAME' ? 'The workflow sets WaldeWorkflow.UPGRADE_BY_NAME' : null),
  },
  {
    since: '2027-01-08',
    useIn: ({ steps }) => {
      const step = steps.find(({ kind }) => kind === 'human');
      return step === undefined ? null : `The step "${step.key}" asks a person`;
    },
  },
  {
    since: '2027-01-09',
    useIn: ({ triggers = [] }) => (triggers.some(({ kind }) => kind === 'conversation') ? 'The workflow uses WaldeTrigger.conversation(...)' : null),
  },
  {
    since: '2027-01-10',
    useIn: ({ steps }) => {
      const step = steps.find((candidate) => 'repeatsOnChange' in candidate);
      return step === undefined ? null : `The step "${step.key}" uses .repeatOnChange()`;
    },
  },
];

/**
 * What a workflow uses that a CLI which writes definitions of
 * `definitionVersion` does not know, as a refusal, or null. The versions are
 * dates, so they order as text.
 */
export function problemOfEarlierCli(source: WorkflowSource, definitionVersion: string): string | null {
  for (const { since, useIn } of LATER_MEMBERS) {
    const use = since > definitionVersion ? useIn(source) : null;
    if (use !== null) {
      return unknownToCli(use);
    }
  }
  return null;
}
