import type { ITaskLogger, TaskExecution } from '@/sdk/domain/entities/task-context';

export type TaskLoggerSeverity = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

/** What identifies the lines one invocation logs: its execution and the kind of trigger that caused it. */
export interface TaskLoggerBinding {
  readonly execution: TaskExecution;
  readonly triggerKind: string;
}

/** Where a logger writes one line; the default is the standard output, which Lambda captures. */
export type TaskLogWriter = (line: string) => void;

/** The tag a line carries, so one request can be followed through every log group of a site. */
export const TASK_LOG_SOURCE = 'walde-task-lambda';

/**
 * The logger of a running Task: one compact JSON line per call. The system
 * keys — when, how severe, which execution, which Task, which trigger — are
 * written after the caller's fields, so a field of the same name cannot
 * overwrite them. The logger never reads the Task's environment: what a line
 * carries is what the caller passes.
 */
export class JsonTaskLogger implements ITaskLogger {
  private readonly execution: TaskExecution;
  private readonly triggerKind: string;
  private readonly write: TaskLogWriter;

  constructor(params: TaskLoggerBinding, write?: TaskLogWriter) {
    this.execution = params.execution;
    this.triggerKind = params.triggerKind;
    this.write = write ?? ((line: string): void => {
      // eslint-disable-next-line no-console
      console.log(line);
    });
  }

  debug(message: string, fields?: Readonly<Record<string, unknown>>): void {
    this.emit('DEBUG', message, fields);
  }

  info(message: string, fields?: Readonly<Record<string, unknown>>): void {
    this.emit('INFO', message, fields);
  }

  warn(message: string, fields?: Readonly<Record<string, unknown>>): void {
    this.emit('WARN', message, fields);
  }

  error(message: string, fields?: Readonly<Record<string, unknown>>): void {
    this.emit('ERROR', message, fields);
  }

  private emit(severity: TaskLoggerSeverity, message: string, fields?: Readonly<Record<string, unknown>>): void {
    const entry: Record<string, unknown> = { ...(fields ?? {}) };
    entry.timestamp = new Date().toISOString();
    entry.severity = severity;
    entry.source = TASK_LOG_SOURCE;
    entry.executionId = this.execution.id;
    entry.taskName = this.execution.taskName;
    entry.taskKind = this.execution.taskKind;
    entry.triggerKind = this.triggerKind;
    entry.message = message;
    this.write(JSON.stringify(entry));
  }
}
