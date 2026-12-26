import type http from 'http';

import type { ILocalEngine, LocalAnswer } from '@/sdk/domain/ports/out/local-engine';
import { isLocalDevCaller } from '@/sdk/infra/dev/is-local-dev-caller';
import { multipartBoundaryOf, readMultipartForm } from '@/sdk/infra/dev/local-multipart-form';

/** The version of what `GET /_walde/dev/project` answers. */
export const LOCAL_PROJECT_API_VERSION = '2026-12-23' as const;

/** Which project a dev server serves, so that a command does not act on the cases of another one. */
export interface LocalProjectV1 {
  readonly apiVersion: typeof LOCAL_PROJECT_API_VERSION;
  /** The directory with `walde.json`, with every symbolic link resolved. */
  readonly root: string;
  readonly sdkVersion: string;
  /** Whether this SDK can run workflows. */
  readonly workflows: boolean;
}

export interface LocalWorkflowRoutesParams {
  readonly project: LocalProjectV1;
  /** Null when the project has neither workflows nor cases, or when the SDK has no engine. */
  readonly engine: ILocalEngine | null;
  readonly logRequest: (pathname: string, statusCode: number) => void;
}

interface RouteCall {
  readonly request: http.IncomingMessage;
  readonly parts: readonly string[];
}

interface RouteAnswer {
  readonly status: number;
  readonly body: Uint8Array | object | null;
  readonly headers?: Readonly<Record<string, string>>;
}

interface Route {
  readonly method: 'GET' | 'POST';
  readonly pattern: RegExp;
  /** `local` takes only a Walde command on this machine. An `open` one is protected by the token or ticket of its address. */
  readonly caller: 'local' | 'open';
  /** Requests that no developer made on purpose are not printed. */
  readonly isQuiet?: true;
  readonly run: (engine: ILocalEngine, call: RouteCall) => Promise<RouteAnswer>;
}

const PROJECT_PATH = '/_walde/dev/project';
const PREFIXES = [PROJECT_PATH, '/_walde/dev/cases/', '/_walde/dev/workflows/', '/_walde/dev/objects/', '/v1/workflow-steps/'];

const ROUTES: readonly Route[] = [
  {
    ...{ method: 'POST', caller: 'local', pattern: /^\/_walde\/dev\/cases\/operations$/ },
    run: async (engine, { request }) => answerOf(await engine.operate({ caseAddress: null, body: await jsonOf(request) })),
  },
  {
    ...{ method: 'POST', caller: 'local', pattern: /^\/_walde\/dev\/cases\/([^/]+)\/operations$/ },
    run: async (engine, { request, parts: [caseAddress] }) => answerOf(await engine.operate({ caseAddress, body: await jsonOf(request) })),
  },
  {
    ...{ method: 'POST', caller: 'local', pattern: /^\/_walde\/dev\/cases\/([^/]+)\/skip$/ },
    run: async (engine, { request, parts: [caseAddress] }) => answerOf(await engine.skip({ caseAddress, body: await jsonOf(request) })),
  },
  {
    ...{ method: 'POST', caller: 'local', pattern: /^\/_walde\/dev\/cases\/([^/]+)\/answer$/ },
    run: async (engine, { request, parts: [caseAddress] }) => answerOf(await engine.answer({ caseAddress, body: await jsonOf(request) })),
  },
  {
    ...{ method: 'POST', caller: 'local', pattern: /^\/_walde\/dev\/workflows\/([^/]+)\/triggers\/([^/]+)$/ },
    run: async (engine, { request, parts: [workflow, triggerId] }) => answerOf(await engine.startFromTrigger({ workflow, triggerId, body: await jsonOf(request) })),
  },
  {
    ...{ method: 'POST', caller: 'open', pattern: /^\/v1\/workflow-steps\/complete\/([^/]+)$/ },
    run: async (engine, { request, parts: [token] }) => {
      const answer = await engine.completeCallback({ token, mediaType: mediaTypeOf(request), body: (await bytesOf(request)).toString('utf8') });
      return answer.kind === 'refused' ? refusedCallback(answer) : answerOf(answer);
    },
  },
  {
    ...{ method: 'POST', caller: 'open', pattern: /^\/v1\/workflow-steps\/case-files$/, isQuiet: true },
    run: async (engine, { request }) => {
      const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '';
      const answer = await engine.stepFiles({ token, body: await jsonOf(request) });
      // The route of the platform answers without metadata.
      return { status: answer.status, body: answer.kind === 'done' ? { payload: answer.payload } : { message: answer.message } };
    },
  },
  { method: 'GET', caller: 'open', pattern: /^\/_walde\/dev\/objects\/([^/]+)$/, isQuiet: true, run: async (engine, { parts: [ticket] }) => downloaded(engine, ticket) },
  { method: 'POST', caller: 'open', pattern: /^\/_walde\/dev\/objects\/([^/]+)$/, isQuiet: true, run: uploaded },
];

/** A body that is no JSON. */
class UnreadableBodyError extends Error {}

/**
 * The routes of workflows and cases. Those of the commands answer only to a
 * command on this machine, because cases can hold copies of real messages.
 * None sends a CORS header, so no page of another origin can read an answer.
 */
export class LocalWorkflowRoutes {
  constructor(private readonly params: LocalWorkflowRoutesParams) {}

  handles(pathname: string): boolean {
    return PREFIXES.some((prefix) => pathname.startsWith(prefix));
  }

  async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const [pathname] = (request.url ?? '/').split('?');
    const route = ROUTES.find(({ method, pattern }) => method === request.method && pattern.test(pathname));
    const { status, body, headers } = await this.answer(request, { pathname, route });
    const isBytes = body instanceof Uint8Array;
    response.writeHead(status, { 'Cache-Control': 'no-store', ...(isBytes || body === null ? {} : { 'Content-Type': 'application/json' }), ...headers });
    response.end(body === null || isBytes ? body : JSON.stringify(body));
    if (route?.isQuiet !== true && pathname !== PROJECT_PATH) {
      this.params.logRequest(pathname, status);
    }
  }

  private async answer(request: http.IncomingMessage, { pathname, route }: { readonly pathname: string; readonly route: Route | undefined }): Promise<RouteAnswer> {
    const { engine, project } = this.params;
    if (route?.caller !== 'open' && !isLocalDevCaller(request)) {
      return { status: 403, body: { code: 'not-local', error: 'This route answers only to a Walde command on this machine.' } };
    }
    if (pathname === PROJECT_PATH && request.method === 'GET') {
      return { status: 200, body: project };
    }
    if (route === undefined) {
      return refused(404, 'Not found');
    }
    if (engine === null) {
      return refused(404, 'This project has no workflow.');
    }
    try {
      return await route.run(engine, { request, parts: (route.pattern.exec(pathname) ?? []).slice(1).map(decoded) });
    } catch (error) {
      return error instanceof UnreadableBodyError
        ? refused(400, 'case/invalid-request: The body must be valid JSON.')
        : refused(500, error instanceof Error ? error.message : 'Unexpected error');
    }
  }
}

/** The form of the platform's API. */
function answerOf(answer: LocalAnswer): RouteAnswer {
  return answer.kind === 'done' ? { status: answer.status, body: { payload: answer.payload, metadata: {} } } : refused(answer.status, answer.message, answer.issues);
}

function refused(status: number, error: string, issues: readonly object[] = []): RouteAnswer {
  return { status, body: { payload: {}, metadata: issues.length === 0 ? { error } : { error, issues } } };
}

/** The other system finds the issues of its result in the payload. */
function refusedCallback({ status, message, issues }: Extract<LocalAnswer, { readonly kind: 'refused' }>): RouteAnswer {
  return { status, body: { payload: issues.length === 0 ? {} : { issues }, metadata: { error: message } } };
}

function downloaded(engine: ILocalEngine, ticket: string): RouteAnswer {
  const found = engine.download(ticket);
  if (found === null) {
    return { status: 403, body: { error: 'The address is not valid or has expired.' } };
  }
  const { contents, contentDisposition, contentType } = found;
  const headers = { 'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff', ...(contentDisposition === null ? {} : { 'Content-Disposition': contentDisposition }) };
  return { status: 200, body: contents, headers };
}

async function uploaded(engine: ILocalEngine, { request, parts: [ticket] }: RouteCall): Promise<RouteAnswer> {
  const boundary = multipartBoundaryOf(request.headers['content-type']);
  const form = boundary === null ? null : readMultipartForm(await bytesOf(request), boundary);
  if (form === null || form.file === null) {
    return { status: 400, body: { error: 'An upload is a multipart/form-data form with a file.' } };
  }
  switch (engine.upload(ticket, { key: form.fields.get('key') ?? '', contents: form.file.bytes })) {
    case 'stored':
      return { status: 204, body: null };
    case 'no-ticket':
      return { status: 403, body: { error: 'The address is not valid or has expired.' } };
    case 'wrong-size':
      return { status: 400, body: { error: 'The file does not have the size that was announced.' } };
  }
}

function mediaTypeOf({ headers }: http.IncomingMessage): string | null {
  return headers['content-type']?.split(';')[0].trim().toLowerCase() ?? null;
}

async function jsonOf(request: http.IncomingMessage): Promise<unknown> {
  const text = (await bytesOf(request)).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new UnreadableBodyError();
  }
}

async function bytesOf(request: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}
