import { describe, expect, it } from 'vitest';

import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';
import type { LocalRunFact } from '@/sdk/domain/ports/out/local-engine';

import { LocalWorkflowConsole } from '../local-workflow-console';

function printed(use: (console: LocalWorkflowConsole) => void): readonly string[] {
  const lines: string[] = [];
  use(new LocalWorkflowConsole((line) => lines.push(line)));
  return lines;
}

const told = (fact: LocalRunFact): readonly string[] =>
  printed((console) => console.tell({ caseReference: 8, workflow: 'handle-request', fact })).map((line) => line.replace('[workflow] #8 handle-request  ', ''));

const localTime = new Date(2026, 11, 25, 10, 14).toISOString();

describe('LocalWorkflowConsole', () => {
  it('names each run by its case and its workflow', () => {
    expect(printed((console) => console.tell({ caseReference: 8, workflow: 'handle-request', fact: { kind: 'ended', escalation: null } }))).toEqual(['[workflow] #8 handle-request  ended']);
  });

  it.each<[LocalRunFact, readonly string[]]>([
    [{ kind: 'started', source: 'api', trigger: null }, ['started through the API']],
    [{ kind: 'started', source: 'schedule', trigger: 'nightly' }, ['started by the schedule nightly']],
    [{ kind: 'started', source: 'event', trigger: 'order.paid' }, ['started by the event order.paid']],
    [{ kind: 'started', source: 'whatsapp', trigger: 'order' }, ['started by the WhatsApp command order']],
    [{ kind: 'step-succeeded', step: 'classify', attempt: 1, durationMs: 412 }, ['classify succeeded in 412 ms']],
    [{ kind: 'step-succeeded', step: 'createOrder', attempt: 2, durationMs: 1_200 }, ['createOrder succeeded in 1.2 s (attempt 2)']],
    [{ kind: 'step-failed', step: 'createOrder', attempt: 1, message: 'The stock service did not answer', retryInMs: 5_000 }, ['createOrder failed: The stock service did not answer. Attempt 2 in 5 s']],
    [{ kind: 'step-failed', step: 'createOrder', attempt: 3, message: 'No stock.', retryInMs: null }, ['createOrder failed: No stock.']],
    [{ kind: 'waits-for-time', step: 'coolDown', until: localTime }, ['coolDown waits until 25 Dec 2026, 10:14', '             Skip the wait: walde workflow skip 8']],
    [
      { kind: 'waits-for-callback', step: 'payment', until: null, url: 'http://localhost:3001/v1/workflow-steps/complete/wct_1' },
      ['payment waits for a callback', "             Answer it: curl -X POST -H 'Content-Type: application/json' -d '{…}' http://localhost:3001/v1/workflow-steps/complete/wct_1"],
    ],
    [
      { kind: 'asks', step: 'approve', person: 'anna@example.com', text: 'Refund 40 EUR?', choices: [{ key: 'yes', label: 'Approve' }, { key: 'no', label: 'Refuse' }] },
      ['approve asks anna@example.com: Refund 40 EUR?', '             Answer it: walde workflow answer 8 "Approve"   (choices: Approve, Refuse)'],
    ],
    [{ kind: 'asks', step: 'approve', person: 'anna@example.com', text: 'Why?', choices: [] }, ['approve asks anna@example.com: Why?', '             Answer it: walde workflow answer 8 "…"']],
    [
      { kind: 'agent-asks', step: 'triage', goal: 'Sort the request.', input: { message: 'Hi' } },
      [
        'triage waits for you, because no agent runs locally: Sort the request.',
        '             Its input: {"message":"Hi"}',
        "             Answer it with the output of the step: walde workflow answer 8 '{…}'",
      ],
    ],
    [{ kind: 'repeated', step: 'createOrder' }, ['createOrder starts again after the restart']],
    [{ kind: 'request-changed' }, ['begins again with the changed request']],
    [{ kind: 'kept-version', version: 2, reason: 'no upgrade' }, ['keeps version 2: no upgrade']],
    [{ kind: 'ended', escalation: 'The owner must take over' }, ['ended and escalated the case: The owner must take over']],
  ])('says %o', (fact, lines) => {
    expect(told(fact)).toEqual(lines);
  });

  it('shows what a terminal would obey in a text of a case', () => {
    expect(told({ kind: 'failed', message: 'one\ntwo \u001b[2J' })).toEqual(['failed: one two \\u001b[2J']);
  });

  it('prints of the log only what should never happen', () => {
    expect(printed((console) => {
      console.log({ level: 'info', message: 'workflows.start', fields: {} });
      console.log({ level: 'error', message: 'workflows.commit.failed', fields: { error: new Error('disk full') } });
    })).toEqual(['[workflow] workflows.commit.failed: disk full']);
  });

  it('lists what starts each workflow, and the cases of the files', () => {
    const workflow = {
      name: 'handle-request', steps: [{}, {}],
      triggers: [{ id: 'nightly', kind: 'schedule' }, { id: 'paid', kind: 'event', name: 'order.paid' }, { id: 'order', kind: 'whatsapp' }],
    } as unknown as CompiledWorkflow;
    const summary = { workflows: [{ name: 'handle-request', version: 3 }], caseCount: 4, runCount: 1 };

    expect(printed((console) => console.ready([workflow], { summary, casesPath: 'dev/cloud/.walde/cases' }))).toEqual([
      'Local workflow: handle-request version 3 (2 steps)',
      '  api                walde workflow start handle-request --local',
      '  schedule nightly   walde workflow start handle-request --local --trigger nightly',
      "  event order.paid   walde event emit order.paid --data '{…}'",
      '  whatsapp order     walde workflow start handle-request --local --trigger order',
      'Local cases: 4 cases, 1 run in progress (dev/cloud/.walde/cases)',
    ]);
  });
});
