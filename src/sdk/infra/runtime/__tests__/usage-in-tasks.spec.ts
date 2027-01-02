import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { bindTaskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import { WaldeUsage } from '@/sdk/domain/entities/grant/walde-usage-grant';
import type { RunUsageQuery } from '@/sdk/domain/entities/run-usage';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import type { ScheduleTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD } from '@/sdk/domain/entities/task-trigger';
import { WaldeTool } from '@/sdk/domain/entities/tool';
import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';
import { WaldeRunUsageAccessError, WaldeRunUsageError, WaldeUsageError } from '@/sdk/domain/errors';
import type { WaldeCloudUsageOperations } from '@/sdk/domain/ports/in/cloud-usage-operations';
import { resetDefaultRunUsageGatewayFactory, setDefaultRunUsageGatewayFactory } from '@/sdk/make-walde-cloud';

import { invokeTask, RecordingTaskLogger, simulateSchedule } from '../task-testing';
import { ToolRuntime } from '../tool-runtime';
import { createToolRun } from '../tool-testing';

const EVENING = { [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'evening', [TRIGGER_PAYLOAD]: undefined };
const DAY = { fromDt: '2026-12-28', toDt: '2026-12-28' };
const PAGE = { ...DAY, runs: [], nextCursor: '' };

describe('the usage of runs in the code of a task', () => {
  let asked: { readonly task: string; readonly query: Required<RunUsageQuery> }[];

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    asked = [];
    setDefaultRunUsageGatewayFactory({
      create: ({ task }) => ({
        runs: async (query) => {
          asked.push({ task, query });
          return PAGE;
        },
        run: async () => { throw new WaldeRunUsageError('run-not-found', 'this account has no such run'); },
      }),
    });
  });
  afterEach(() => {
    resetDefaultRunUsageGatewayFactory();
    vi.restoreAllMocks();
  });

  /** Runs `work` in a scheduled task. */
  const inTask = async <T>(work: (usage: WaldeCloudUsageOperations) => Promise<T>, permissions: readonly unknown[] = [WaldeUsage.grant().read()]): Promise<T> => {
    let result: T | null = null;
    class ReadUsage extends WaldeTask<undefined, void, ScheduleTriggerSource> {
      readonly triggers = [EVENING];
      readonly inputSchema = WaldeInput.none();
      readonly permissions = permissions as never;
      async handler(): Promise<void> {
        result = await work((this.cloud() as unknown as { usage(): WaldeCloudUsageOperations }).usage());
      }
    }
    await invokeTask(new ReadUsage(), { context: simulateSchedule({ triggerId: EVENING.id, taskName: 'read-usage' }).context, input: undefined });
    return result!;
  };

  it('is asked for under the name of the task, with every member of the query', async () => {
    expect((await inTask(async (usage) => await usage.runs(DAY).resolve())).unwrap()).toEqual(PAGE);
    await inTask(async (usage) => await usage.runs({ ...DAY, projectId: 'p-1', agentSlug: 'tenant/support', limit: 1_000, cursor: 'next' }).resolve());
    expect(asked).toEqual([
      { task: 'read-usage', query: { ...DAY, projectId: '', agentSlug: '', limit: 200, cursor: '' } },
      { task: 'read-usage', query: { ...DAY, projectId: 'p-1', agentSlug: 'tenant/support', limit: 1_000, cursor: 'next' } },
    ]);
  });

  it('answers a refusal as an error with its reason', async () => {
    const error = (await inTask(async (usage) => await usage.run('r-1').resolve())).unwrapErr();
    expect(error).toBeInstanceOf(WaldeRunUsageError);
    expect(error).toMatchObject({ reason: 'run-not-found', retryAfterSeconds: 0 });
  });

  it('is there for a tool of an agent, under the task that runs it', async () => {
    class CountRuns extends WaldeTool<unknown, { readonly runs: number }> {
      readonly description = 'Counts the runs of a day.';
      readonly inputSchema = z.object({});
      readonly outputSchema = z.object({ runs: z.number() });
      readonly permissions = [WaldeUsage.grant().read()] as const;
      async handler(): Promise<{ readonly runs: number }> {
        return { runs: (await this.cloud().usage().runs(DAY).resolve()).unwrap().runs.length };
      }
    }
    const context: WaldeToolContext = { logger: new RecordingTaskLogger(), signal: new AbortController().signal, run: createToolRun() };
    bindTaskOfToolCall(context, 'walde-chat-support');
    expect(await new ToolRuntime({ toolName: 'count-runs' }).invoke(new CountRuns(), {}, context)).toMatchObject({ kind: 'succeeded', output: { runs: 0 } });
    expect(asked.map(({ task }) => task)).toEqual(['walde-chat-support']);
  });

  it('is refused before any request without the grant', async () => {
    const error = (await inTask(async (usage) => await usage.runs(DAY).resolve(), [])).unwrapErr();
    expect(error).toBeInstanceOf(WaldeRunUsageAccessError);
    expect(error.message).toBe('The handler ReadUsage may not read the usage of runs. Add WaldeUsage.grant().read() to its readonly permissions.');
    expect(asked).toEqual([]);
  });

  it('is not there on a machine that the platform does not run', async () => {
    resetDefaultRunUsageGatewayFactory();
    const error = (await inTask(async (usage) => await usage.runs(DAY).resolve())).unwrapErr();
    expect(error).toBeInstanceOf(WaldeUsageError);
    expect(error.message).toMatch(/^The usage of runs cannot be read from here\./);
  });
});
