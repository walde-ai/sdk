import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { WorkflowUpgradeInvocationV1 } from '@/sdk/contracts/workflow-upgrade/v1/workflow-upgrade-v1';
import { WaldeWorkflowVersion } from '@/sdk/domain/entities/workflow/walde-workflow-version';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import { createWorkflowUpgradeHandler } from '../workflow-upgrade-handler';

class FlowV2 extends WaldeWorkflowVersion {
  static readonly version = '2';
  static readonly stateSchema = z.object({ message: z.string(), count: z.number() });
}
class FlowV1 extends WaldeWorkflowVersion {
  static readonly version = '1';
  static readonly stateSchema = z.object({ message: z.string() });
  static upgrade(state: { message: string }): { message: string; count: number } {
    if (state.message === 'broken') {
      throw new TypeError('No count');
    }
    return { ...state, count: 0 };
  }
}

const INVOCATION: WorkflowUpgradeInvocationV1 = {
  waldeInvocation: 'workflow-upgrade', apiVersion: '2026-12-24', workflow: 'orders', fromClass: '1', toClass: '2', state: { message: 'hi' },
};
const HOST = { awsRequestId: 'request-1' } as TaskHostContext;

describe('createWorkflowUpgradeHandler', () => {
  const lines: Readonly<Record<string, unknown>>[] = [];
  const handler = createWorkflowUpgradeHandler({ workflow: 'orders', versions: [FlowV2, FlowV1] });

  beforeEach(() => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(JSON.parse(line) as Readonly<Record<string, unknown>>); });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('answers the state of the newer class and logs nothing', async () => {
    expect(await handler.handle(INVOCATION, HOST)).toEqual({ apiVersion: '2026-12-24', status: 'upgraded', state: { message: 'hi', count: 0 } });
    expect(lines).toEqual([]);
  });

  it('answers a failure and logs its details, without the state', async () => {
    const answer = await handler.handle({ ...INVOCATION, state: { message: 'broken' } }, HOST);

    expect(answer).toStrictEqual({ apiVersion: '2026-12-24', status: 'failed', code: 'upgrade-failed', versionClass: '1', message: 'No count', issues: [] });
    expect(lines).toEqual([expect.objectContaining({
      severity: 'ERROR', message: 'workflow.upgrade.failed', executionId: 'request-1', taskName: 'orders.upgrade', taskKind: 'workflow-upgrade',
      workflow: 'orders', fromClass: '1', toClass: '2', versionClass: '1', code: 'upgrade-failed', reason: 'No count',
      errorName: 'TypeError', errorMessage: 'No count', errorStack: expect.stringContaining('upgrade') as unknown,
    })]);
    expect(JSON.stringify(lines)).not.toContain('broken');
  });

  it.each([
    ['nothing', undefined],
    ['a list', [INVOCATION]],
    ['the message of a step', { ...INVOCATION, waldeInvocation: 'workflow-step' }],
    ['another version', { ...INVOCATION, apiVersion: '2027-01-01' }],
    ['another workflow', { ...INVOCATION, workflow: 'refunds' }],
    ['no class to come from', { ...INVOCATION, fromClass: undefined }],
    ['no class to reach', { ...INVOCATION, toClass: null }],
    ['a state that is a list', { ...INVOCATION, state: [] }],
  ])('throws for %s', async (_label, event) => {
    await expect(handler.handle(event, HOST)).rejects.toThrow('The upgrade function of the workflow "orders" received a message it cannot read');
  });
});
