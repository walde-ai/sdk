import type { ToolOutcomeDocument } from '@/sdk/domain/entities/tool-outcome';
import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { ILocalToolRunner, LocalToolRunRequest } from '@/sdk/domain/ports/out/local-tool-runner';
import { LOCAL_DEV_CALLER_HEADER, LOCAL_DEV_CALLER_HEADER_VALUE } from '@/sdk/infra/dev/is-local-dev-caller';

import { type FetchLike, type LocalRouteRequest, LocalTriggerHttpClient } from './local-trigger-http-client';

/** The prefix of the route of every local tool: `POST /_walde/dev/tools/<tool>`. */
export const LOCAL_TOOLS_ROUTE_PREFIX = '/_walde/dev/tools/';

export interface LocalToolsHttpClientParams {
  readonly baseUrl: string;
  readonly fetchImpl: FetchLike;
}

const OUTCOME_KINDS: readonly string[] = ['succeeded', 'invalid-input', 'invalid-output', 'failed'] satisfies ToolOutcomeDocument['kind'][];

/** Runs a tool through the tools route of the dev server, over the transport every local route shares. */
export class LocalToolsHttpClient implements ILocalToolRunner {
  private readonly transport: LocalTriggerHttpClient;

  constructor(params: LocalToolsHttpClientParams) {
    this.transport = new LocalTriggerHttpClient(params);
  }

  async run(request: LocalToolRunRequest): Promise<ToolOutcomeDocument> {
    const route: LocalRouteRequest = {
      path: `${LOCAL_TOOLS_ROUTE_PREFIX}${encodeURIComponent(request.toolName)}`,
      port: request.port,
      subject: `the tool "${request.toolName}"`,
      headers: { [LOCAL_DEV_CALLER_HEADER]: LOCAL_DEV_CALLER_HEADER_VALUE },
      body: JSON.stringify({ input: request.data, person: request.person }),
    };
    const response = await this.transport.post(route);
    if (response.status !== 200) {
      throw this.transport.refusalOf(response, route, {
        fallbackMessage: `walde dev refuses the tool "${request.toolName}".`,
        details: { tool: request.toolName },
      });
    }
    if (typeof response.document?.kind !== 'string' || !OUTCOME_KINDS.includes(response.document.kind)) {
      throw new WaldeUnexpectedError('walde dev answered a document that is not a tool run', new Error(response.text.slice(0, 500)));
    }
    return response.document as unknown as ToolOutcomeDocument;
  }
}
