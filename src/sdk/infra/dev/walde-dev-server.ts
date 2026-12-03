import * as http from 'http';
import * as path from 'path';
import * as fs from 'fs/promises';
import { pathToFileURL } from 'url';

import { WaldeApi } from '@/sdk/domain/entities/api';
import { LocalWaldeCloudConfigSource } from '@/sdk/infra/dev/local-notification-relay';
import { WaldeApiHandler, LambdaProxyResult } from '@/sdk/infra/lambda/walde-api-handler';
import { setDefaultWaldeCloudConfigSource } from '@/sdk/make-walde-cloud';

const API_ROUTE_PREFIX = '/_walde/api/';

interface WaldeDevServerResponse {
  payload: unknown;
  metadata: Record<string, unknown>;
}

type WaldeApiConstructor = new () => WaldeApi<unknown, unknown>;

export interface WaldeDevServerParams {
  apisDirectory: string;
  port: number;
}

export class WaldeDevServer {
  private readonly routes: Map<string, WaldeApiConstructor>;

  constructor(private readonly params: WaldeDevServerParams) {
    this.routes = new Map<string, WaldeApiConstructor>();
  }

  async start(): Promise<void> {
    this.configureLocalNotificationRelay();
    await this.loadRoutes();

    const server = http.createServer(async (request, response) => {
      await this.handleRequest(request, response);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.params.port, () => {
        resolve();
      });
    });
  }

  /**
   * Stand in for the deploy path's notification configuration so the
   * documented no-argument `MakeWaldeCloud()` works locally: the deploy path
   * injects `WALDE_NOTIFICATION_TOPIC_ARN` / `WALDE_TENANT_ID` into every
   * user Cloud Lambda, and this process runs the same handlers with neither
   * set — every local notification would otherwise fail with a
   * `WaldeConfigurationError`. The local sentinel source is injected through
   * the factory's composition seam (dependency injection — the environment
   * is never written), so the environment-loading code is not exercised in
   * local dev; the sentinel ARN it carries routes publishes to the
   * log-based `ConsoleEventPublisher` (see `local-notification-relay.ts`).
   * A developer who exported a real topic ARN keeps the environment
   * source — the real (SNS) publish path.
   */
  private configureLocalNotificationRelay(): void {
    if (process.env.WALDE_NOTIFICATION_TOPIC_ARN) {
      console.log(
        'Notification relay: WALDE_NOTIFICATION_TOPIC_ARN is set in the environment; MakeWaldeCloud() will publish to it.'
      );
      return;
    }

    setDefaultWaldeCloudConfigSource(new LocalWaldeCloudConfigSource());
    console.log(
      'Notification relay: local mode — MakeWaldeCloud() notifications are logged to this console instead of emailed.'
    );
  }

  private async loadRoutes(): Promise<void> {
    const entries = await fs.readdir(this.params.apisDirectory, { withFileTypes: true });

    for (const entry of entries) {
      if (!entry.isFile()) {
        continue;
      }
      if (!entry.name.endsWith('.ts')) {
        continue;
      }
      if (entry.name === 'index.ts') {
        continue;
      }

      const routeName = entry.name.replace(/\.ts$/, '');
      const filePath = path.join(this.params.apisDirectory, entry.name);
      const moduleUrl = pathToFileURL(filePath).href;
      const loadedModule = await import(moduleUrl);
      const maybeConstructor = this.pickApiConstructor(loadedModule);

      if (maybeConstructor) {
        this.routes.set(routeName, maybeConstructor);
      }
    }
  }

  private pickApiConstructor(module: Record<string, unknown>): WaldeApiConstructor | undefined {
    for (const exportedValue of Object.values(module)) {
      if (typeof exportedValue !== 'function') {
        continue;
      }

      const prototype = (exportedValue as { prototype?: unknown }).prototype;
      if (!prototype) {
        continue;
      }

      if (Object.prototype.isPrototypeOf.call(WaldeApi.prototype, prototype)) {
        return exportedValue as WaldeApiConstructor;
      }
    }

    return undefined;
  }

  /**
   * Route matching, method handling, and 404s live here; everything else is
   * delegated to the same `WaldeApiHandler` the deployed Lambda runs, so the
   * request-handling contract (raw-body parsing, schema validation, response
   * envelope and headers) has exactly one implementation. Duplicating those
   * rules here is what produced the #939 request-body drift: the dev server
   * and the Lambda runtime were parallel implementations of one contract and
   * they diverged. The dev server now synthesizes an API-Gateway-v2-shaped
   * event carrying the raw body string and maps the returned proxy result
   * (status, headers, JSON body) onto the HTTP response.
   */
  private async handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const requestPath = request.url ?? '/';
    const routeMatch = requestPath.match(/^\/_walde\/api\/([a-z0-9-]+)$/);
    const method = request.method ?? 'GET';

    if (!routeMatch) {
      this.writeJsonResponse(response, 404, {
        payload: {},
        metadata: { error: 'Not found' },
      });
      this.logRequest(requestPath, 404);
      return;
    }

    const routeKey = routeMatch[1];
    const handlerConstructor = this.routes.get(routeKey);

    if (!handlerConstructor) {
      this.writeJsonResponse(response, 404, {
        payload: {},
        metadata: { error: 'Not found' },
      });
      this.logRequest(requestPath, 404);
      return;
    }

    if (method !== 'GET' && method !== 'POST') {
      this.writeJsonResponse(response, 404, {
        payload: {},
        metadata: { error: 'Not found' },
      });
      this.logRequest(requestPath, 404);
      return;
    }

    try {
      const rawBody = method === 'POST' ? await this.readRawBody(request) : undefined;
      const proxyResult = await this.invokeSharedHandler(handlerConstructor, {
        method,
        requestPath,
        routeKey,
        rawBody,
      });
      this.writeProxyResult(response, proxyResult);
      this.logRequest(requestPath, proxyResult.statusCode);
    } catch (error) {
      // Only handler construction or the wrapper itself can throw here —
      // `WaldeApiHandler.handle` maps handler errors onto envelopes. Surface
      // construction failures the same way the old implementation did.
      const message = error instanceof Error ? error.message : 'Unexpected error';
      this.writeJsonResponse(response, 500, {
        payload: {},
        metadata: { error: message },
      });
      this.logRequest(requestPath, 500);
    }
  }

  private async invokeSharedHandler(
    handlerConstructor: WaldeApiConstructor,
    request: { method: string; requestPath: string; routeKey: string; rawBody: string | undefined }
  ): Promise<LambdaProxyResult> {
    const handler = new handlerConstructor();
    const wrapper = new WaldeApiHandler(handler);
    // API Gateway HTTP API (v2) shape: `body` carries the raw (unparsed)
    // request-body string; an empty body is normalized to `undefined` exactly
    // like the Lambda runtime observes for a body-less request.
    const event = {
      body: request.rawBody === '' ? undefined : request.rawBody,
      rawPath: request.requestPath,
      routeKey: `${request.method} ${API_ROUTE_PREFIX}${request.routeKey}`,
      requestContext: {
        requestId: `local-${Date.now()}`,
        http: {
          method: request.method,
          path: request.requestPath,
        },
      },
    };
    return await wrapper.handle(event);
  }

  private writeProxyResult(response: http.ServerResponse, proxyResult: LambdaProxyResult): void {
    response.statusCode = proxyResult.statusCode;
    for (const [headerName, headerValue] of Object.entries(proxyResult.headers ?? {})) {
      response.setHeader(headerName, headerValue);
    }
    response.end(proxyResult.body);
  }

  private async readRawBody(request: http.IncomingMessage): Promise<string | undefined> {
    const chunks: Uint8Array[] = [];

    await new Promise<void>((resolve, reject) => {
      request.on('data', (chunk: Uint8Array) => {
        chunks.push(chunk);
      });
      request.once('end', () => {
        resolve();
      });
      request.once('error', (error) => {
        reject(error);
      });
    });

    if (chunks.length === 0) {
      return undefined;
    }

    return Buffer.concat(chunks).toString('utf8');
  }

  private writeJsonResponse(
    response: http.ServerResponse,
    statusCode: number,
    body: WaldeDevServerResponse
  ): void {
    response.statusCode = statusCode;
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    response.end(JSON.stringify(body));
  }

  private logRequest(pathname: string, statusCode: number): void {
    console.log(`${pathname} -> ${statusCode}`);
  }
}
