import { formatIssueSentence } from '@/sdk/domain/entities/input-issues';
import type { WaldeInputIssue, WaldeInputSchema, WaldeInputSchemaResult } from '@/sdk/domain/entities/task-input';
import type { WaldeTool, WaldeToolClass } from '@/sdk/domain/entities/tool';
import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';
import { toolNameOfClass } from '@/sdk/domain/entities/tool-name';
import type { ToolOutcome } from '@/sdk/domain/entities/tool-outcome';
import { isWaldeToolError } from '@/sdk/domain/errors';

import { nodeToolContextProvider } from './node-tool-context-provider';

export interface ToolRuntimeParams {
  /**
   * The name the model sees, as the tool's definition carries it; null
   * derives it from the class, which reads a digit after a dash differently:
   * `GetOrder2` is `get_order2`, also when its file is `get-order-2.ts`.
   */
  readonly toolName: string | null;
}

/** The fields every log line of a call carries. */
type ToolLogFields = Readonly<Record<'tool' | 'runId' | 'callKey', string>>;

function issuesOf(result: WaldeInputSchemaResult<unknown>): readonly WaldeInputIssue[] {
  return (result.error?.issues ?? []).map((issue) => ({ path: [...issue.path], message: issue.message }));
}

/** The issue of a value JSON cannot carry, such as one that contains itself; null when JSON can. */
function jsonIssueOf(value: unknown): WaldeInputIssue | null {
  try {
    JSON.stringify(value);
    return null;
  } catch (error) {
    return { path: [], message: error instanceof Error ? error.message : String(error) };
  }
}

/** The text with a final period, unless a schema's own message already ends the sentence. */
function asSentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/**
 * The one place that runs a tool: it parses the input, runs the handler
 * inside the context of the call, parses the result, and answers how the
 * call ended. It never throws for what a tool does. A failure is logged
 * through the context's logger, without the input or the output, because
 * both can carry a customer's data.
 */
export class ToolRuntime {
  constructor(private readonly params: ToolRuntimeParams) {}

  async invoke<TInput, TOutput>(
    tool: WaldeTool<TInput, TOutput>,
    rawInput: unknown,
    context: WaldeToolContext,
  ): Promise<ToolOutcome<TOutput>> {
    const toolName = this.params.toolName ?? toolNameOfClass(tool.constructor as WaldeToolClass);
    const logFields: ToolLogFields = { tool: toolName, runId: context.run.id, callKey: context.run.callKey };
    const startedAt = Date.now();
    try {
      const input = (tool.inputSchema as WaldeInputSchema<TInput>).safeParse(rawInput);
      if (!input.success) {
        const issues = issuesOf(input);
        context.logger.warn('tool.input.rejected', { ...logFields, paths: issues.map((issue) => issue.path.map(String).join('.')) });
        return { kind: 'invalid-input', message: asSentence(`The input of ${toolName} is not valid: ${formatIssueSentence(issues)}`), issues };
      }
      const returned = await nodeToolContextProvider.run(context, async () => await tool.handler(input.data as TInput));
      const durationMs = Date.now() - startedAt;
      const output = (tool.outputSchema as WaldeInputSchema<TOutput>).safeParse(returned);
      const jsonIssue = output.success ? jsonIssueOf(output.data) : null;
      if (!output.success || jsonIssue !== null) {
        const issues = jsonIssue === null ? issuesOf(output) : [jsonIssue];
        context.logger.error('tool.output.rejected', { ...logFields, issues });
        return { kind: 'invalid-output', message: `${toolName} returned a result that does not match its output schema.`, issues };
      }
      return { kind: 'succeeded', output: output.data as TOutput, durationMs };
    } catch (thrown) {
      return this.failed(thrown, { toolName, logFields, context, durationMs: Date.now() - startedAt });
    }
  }

  private failed(
    thrown: unknown,
    call: { readonly toolName: string; readonly logFields: ToolLogFields; readonly context: WaldeToolContext; readonly durationMs: number },
  ): ToolOutcome<never> {
    const error = thrown instanceof Error ? thrown : new Error(String(thrown));
    call.context.logger.error('tool.handler.failed', {
      ...call.logFields,
      errorName: error.name,
      errorMessage: error.message,
      errorStack: error.stack,
    });
    return {
      kind: 'failed',
      message: error.message,
      error,
      shownToModel: isWaldeToolError(error) ? error.message : `${call.toolName} failed.`,
      durationMs: call.durationMs,
    };
  }
}
