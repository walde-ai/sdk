import { type Option, none } from '@/std';

import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { WaldeTool } from '@/sdk/domain/entities/tool';
import type { WaldeRunPerson, WaldeToolRun } from '@/sdk/domain/entities/tool-context';
import type { WaldeToolFiles } from '@/sdk/domain/entities/tool-files';
import type { ToolOutcome } from '@/sdk/domain/entities/tool-outcome';

import { RecordingToolFiles } from './recording-tool-files';
import { RecordingTaskLogger } from './task-testing';
import { ToolRuntime } from './tool-runtime';

/** What a test may set of the run a tool reads; each member has a fixed test value when omitted. */
export interface CreateToolRunParams {
  /** `test-run` when omitted. */
  readonly id?: string;
  /** `test` when omitted. */
  readonly agent?: string;
  /** `test` when omitted. */
  readonly profile?: string;
  /** `test-call` when omitted. */
  readonly callKey?: string;
  /** Nobody when omitted. */
  readonly person?: Option<WaldeRunPerson>;
}

/** The run a tool reads on `this.context.run`, for a test. */
export function createToolRun(params: CreateToolRunParams = {}): WaldeToolRun {
  return Object.freeze({
    id: params.id ?? 'test-run',
    agent: params.agent ?? 'test',
    profile: params.profile ?? 'test',
    callKey: params.callKey ?? 'test-call',
    person: params.person ?? none(),
  });
}

export interface InvokeToolParams {
  /** The input before validation, as the model would send it. */
  readonly input: unknown;
  /** The run the tool reads; the one of `createToolRun()` when omitted. */
  readonly run?: WaldeToolRun;
  /** The logger of the call, such as a `RecordingTaskLogger` a test reads back. */
  readonly logger?: ITaskLogger;
  /** The stop signal of the run; one that never fires when omitted. */
  readonly signal?: AbortSignal;
  /** The files of the run, such as a `RecordingToolFiles` that a test fills and reads back; none when omitted. */
  readonly files?: WaldeToolFiles;
}

/** Runs one tool through the real runtime, with no agent and no model, and answers how the call ended. */
export async function invokeTool<TInput, TOutput>(
  tool: WaldeTool<TInput, TOutput>,
  params: InvokeToolParams,
): Promise<ToolOutcome<TOutput>> {
  return await new ToolRuntime({ toolName: null }).invoke(tool, params.input, {
    logger: params.logger ?? new RecordingTaskLogger(),
    signal: params.signal ?? new AbortController().signal,
    run: params.run ?? createToolRun(),
    files: params.files ?? new RecordingToolFiles(),
  });
}
