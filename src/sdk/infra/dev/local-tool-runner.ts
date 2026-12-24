import { createHash, randomUUID } from 'crypto';

import { none, some } from '@/std';

import type { WaldeRunPerson } from '@/sdk/domain/entities/tool-context';
import type { ToolDefinition } from '@/sdk/domain/entities/tool-definition';
import { type ToolOutcomeDocument, toolOutcomeDocumentOf } from '@/sdk/domain/entities/tool-outcome';
import { JsonTaskLogger } from '@/sdk/infra/runtime/json-task-logger';
import { ToolRuntime } from '@/sdk/infra/runtime/tool-runtime';

/** The agent and the profile of a run that no agent started. */
const LOCAL_RUN_OWNER = 'local';

/** What the tools route answers: the outcome of the call, or why it made none. */
export type LocalToolAnswer =
  | { readonly status: 200; readonly body: ToolOutcomeDocument }
  | { readonly status: 400 | 404; readonly body: { readonly code: 'invalid-body' | 'unknown-tool'; readonly error: string } };

interface LocalToolCall {
  readonly input: unknown;
  readonly person: WaldeRunPerson | null;
}

function refusedBody(error: string): LocalToolAnswer {
  return { status: 400, body: { code: 'invalid-body', error } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The person of a body; undefined when the value is neither null nor a person with its three members. */
function readPerson(value: unknown): WaldeRunPerson | null | undefined {
  if (value === null || value === undefined) {
    return null;
  }
  if (!isRecord(value) || typeof value.email !== 'string' || typeof value.name !== 'string' || typeof value.language !== 'string') {
    return undefined;
  }
  return Object.freeze({ email: value.email, name: value.name, language: value.language });
}

function readCall(rawBody: string | undefined): LocalToolCall | string {
  let body: unknown;
  try {
    body = JSON.parse(rawBody ?? '');
  } catch {
    return 'The body of a tool run must be JSON: { "input": <json>, "person": null | { "email", "name", "language" } }.';
  }
  if (!isRecord(body)) {
    return 'The body of a tool run must be a JSON object with the member "input".';
  }
  const person = readPerson(body.person);
  if (person === undefined) {
    return 'The person of a tool run must have the members "email", "name" and "language", each a string.';
  }
  return { input: body.input, person };
}

/**
 * Runs the tools of the workspace for `walde tool run`, against the local
 * stores and files of the running `walde dev`. No agent and no model take
 * part: the run names `local` as both the agent and the profile.
 */
export class LocalToolRunner {
  private readonly toolsByFileName: ReadonlyMap<string, ToolDefinition>;

  constructor(definitions: readonly ToolDefinition[]) {
    this.toolsByFileName = new Map(definitions.map((definition) => [definition.fileName, definition]));
  }

  async run(fileName: string, rawBody: string | undefined): Promise<LocalToolAnswer> {
    const definition = this.toolsByFileName.get(fileName);
    if (definition === undefined) {
      const names = [...this.toolsByFileName.keys()].sort();
      const known = names.length > 0 ? `The tools are: ${names.join(', ')}.` : 'The directory has no tool.';
      return { status: 404, body: { code: 'unknown-tool', error: `No tool "${fileName}" in dev/cloud/src/tools. ${known}` } };
    }
    const call = readCall(rawBody);
    if (typeof call === 'string') {
      return refusedBody(call);
    }
    return { status: 200, body: await this.invoke(definition, call) };
  }

  private async invoke(definition: ToolDefinition, call: LocalToolCall): Promise<ToolOutcomeDocument> {
    const runId = `local-${randomUUID()}`;
    const outcome = await new ToolRuntime({ toolName: definition.toolName }).invoke(new definition.toolClass(), call.input, {
      logger: new JsonTaskLogger({ execution: { id: runId, taskName: definition.toolName, taskKind: 'task' }, triggerKind: 'tool' }),
      signal: new AbortController().signal,
      run: Object.freeze({
        id: runId,
        agent: LOCAL_RUN_OWNER,
        profile: LOCAL_RUN_OWNER,
        // The form of a real key, 64 hexadecimal characters; every local call is a new one.
        callKey: createHash('sha256').update(runId).digest('hex'),
        person: call.person === null ? none() : some(call.person),
      }),
    });
    return toolOutcomeDocumentOf(outcome);
  }
}
