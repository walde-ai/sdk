import type { WaldeRunPerson } from '@/sdk/domain/entities/tool-context';
import type { ToolOutcomeDocument } from '@/sdk/domain/entities/tool-outcome';

/** One run of a tool of the workspace, for `walde tool run`. */
export interface LocalToolRunRequest {
  /** The name of the tool's file, `get-order`. */
  readonly toolName: string;
  /** The input, as the model would send it. */
  readonly data: unknown;
  /** The person of the run, or null for a run with nobody. */
  readonly person: WaldeRunPerson | null;
  /** The port `walde dev` serves on. */
  readonly port: number;
}

export interface ILocalToolRunner {
  /**
   * Runs the tool in the running `walde dev` and answers its outcome. Throws
   * `WaldeConfigurationError` when `walde dev` is not running,
   * `WaldeValidationError` when the workspace has no such tool or the body is
   * refused, and `WaldeUnexpectedError` for any other answer.
   */
  run(request: LocalToolRunRequest): Promise<ToolOutcomeDocument>;
}
