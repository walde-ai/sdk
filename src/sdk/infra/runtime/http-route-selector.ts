import type { ISharedInvocationSelector, SharedInvocation } from '@/sdk/domain/ports/in/shared-invocation-selector';
import {
  completeHttpApiOutcome,
  decodeApiGatewayV2Event,
  isApiGatewayV2Event,
  type HttpApiInvocationAdapterOptions,
} from './http-api-invocation-adapter';

/** A task reached over HTTP, with its effective path: the path it declares, or its name. */
export interface HttpRoute {
  readonly taskName: string;
  readonly routeName: string;
}

/**
 * Chooses the task of an HTTP request by the event's `routeKey`, such as
 * `POST /delete-order` or `POST /webhooks/stripe`, whose path it compares
 * whole: the route API Gateway matched, and the one whose
 * token check has run. `rawPath` can differ from it, and the body, the query
 * and the headers belong to the caller, so none of them is read. An event
 * shaped as HTTP without a known route key names no task.
 */
export class HttpRouteSelector implements ISharedInvocationSelector {
  private readonly taskNamesByPath: ReadonlyMap<string, string>;

  constructor(routes: readonly HttpRoute[], private readonly options: HttpApiInvocationAdapterOptions = {}) {
    this.taskNamesByPath = new Map(routes.map((route) => [`/${route.routeName}`, route.taskName]));
  }

  select(rawEvent: unknown): SharedInvocation | undefined {
    if (!isApiGatewayV2Event(rawEvent)) {
      return undefined;
    }
    const { routeKey } = rawEvent as { routeKey?: unknown };
    const route = typeof routeKey === 'string' ? /^[A-Z]+ (\/\S*)$/.exec(routeKey) : null;
    const decoded = decodeApiGatewayV2Event(rawEvent);
    const event = decoded.ok ? decoded.invocation.event : decoded.event;
    return {
      triggerKind: 'http-api',
      taskName: route === null ? undefined : this.taskNamesByPath.get(route[1]),
      errorId: event.id,
      logFields: { routeKey: typeof routeKey === 'string' ? routeKey : '' },
      complete: (outcome) => completeHttpApiOutcome({
        outcome,
        event,
        completionMeta: decoded.completionMeta,
      } as Parameters<typeof completeHttpApiOutcome>[0], this.options),
    };
  }
}
