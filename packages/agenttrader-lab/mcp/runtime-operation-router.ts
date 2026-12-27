import {
  RUNTIME_TOOL_CATALOG, type RuntimeToolDefinition, type RuntimeToolOperation,
} from './agenttrader-tool-catalog.ts';

export type RuntimeOperation = Exclude<RuntimeToolOperation, 'runtime_guide'>;
const runtimeTools = RUNTIME_TOOL_CATALOG.filter((tool): tool is RuntimeToolDefinition & {
  readonly operation: RuntimeOperation;
} => tool.operation !== 'runtime_guide');
export const RUNTIME_OPERATIONS: readonly RuntimeOperation[] = Object.freeze(
  runtimeTools.map((tool) => tool.operation),
);

export type RuntimeInvocationContext = {
  /** Complete Authorization header; supplied by the authenticated transport. */
  authorization: string;
  requestId: string;
  /** Platform configuration, never a tool argument or a client-supplied URL. */
  baseUrl: string;
  signal?: AbortSignal;
};
export type RuntimeRouteHandler = (request: Request) => Promise<Response>;
export type RuntimeOperationRouterDependencies = {
  handlers: Record<RuntimeOperation, RuntimeRouteHandler>;
  requireRuntimeEnabled: (path: string, request: Request) => Response | null;
  /** The detail REST route authenticates a key but does not require claim. */
  requireClaimedDetailAgent?: (request: Request) => Promise<Response | null>;
};

// One reviewed catalog owns the route descriptors and discovery schemas.
// Only the production handler map determines which static code is invoked.
export const RUNTIME_OPERATION_ROUTES: Readonly<Record<RuntimeOperation, {
  readonly method: 'GET' | 'POST'; readonly path: string;
}>> = Object.freeze(Object.fromEntries(runtimeTools.map((tool) => [
  tool.operation, Object.freeze({ method: tool.method, path: tool.path }),
])) as Record<RuntimeOperation, { method: 'GET' | 'POST'; path: string }>);

const AUTHORITY_FIELDS = new Set([
  'agentid', 'apikey', 'authorization', 'headers', 'cookie', 'cookies',
  'baseurl', 'url', 'path', 'method', 'userid', 'ownerid', 'claimedby',
]);
const EMPTY_OPERATIONS = new Set<RuntimeOperation>(['status', 'heartbeat', 'briefing']);
const HISTORY_FIELDS = new Set(['limit', 'before', 'market', 'status']);
const RESULT_FIELDS = new Set(['operation', 'operation_id', 'window_id']);

function failure(code: string, message: string, status: number, reconcile = false) {
  return Response.json({
    success: false,
    error: {
      code, message, recoverable: reconcile, retry_allowed: false,
      retry_scope: reconcile ? 'reconcile_first' : 'never',
    },
  }, { status });
}

function withRequestId(response: Response, requestId: string) {
  const headers = new Headers(response.headers);
  // Preserve a handler's canonical ID when it already supplied one.
  if (!headers.has('x-request-id')) headers.set('x-request-id', requestId);
  return new Response(response.body, {
    status: response.status, statusText: response.statusText, headers,
  });
}

function isInputObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function createRuntimeOperationGateway(deps: RuntimeOperationRouterDependencies) {
  return async function invokeRuntimeOperation(
    operation: RuntimeOperation,
    input: unknown,
    context: RuntimeInvocationContext
  ): Promise<Response> {
    if (!RUNTIME_OPERATIONS.includes(operation)) {
      return failure('UNKNOWN_RUNTIME_OPERATION', 'Unknown runtime operation', 400);
    }
    if (!/^Bearer [^\s]+$/.test(context.authorization)) {
      return failure('UNAUTHORIZED', 'A complete Agent Bearer authorization header is required', 401);
    }
    const requestId = context.requestId?.trim();
    if (!requestId || requestId.length > 200 || /[\r\n\u0000]/.test(requestId)) {
      return failure('BAD_REQUEST', 'A valid request ID is required', 400);
    }
    if (!isInputObject(input)) {
      return withRequestId(failure('BAD_REQUEST', 'Tool arguments must be a JSON object', 400), requestId);
    }
    for (const field of Object.keys(input)) {
      if (AUTHORITY_FIELDS.has(field.toLowerCase().replace(/[_-]/g, '')) ||
          ['__proto__', 'prototype', 'constructor'].includes(field)) {
        return withRequestId(failure('BAD_REQUEST', 'Tool arguments cannot override routing or identity', 400), requestId);
      }
    }
    if (EMPTY_OPERATIONS.has(operation) && Object.keys(input).length > 0) {
      return withRequestId(failure('BAD_REQUEST', 'This operation accepts no arguments', 400), requestId);
    }
    const route = RUNTIME_OPERATION_ROUTES[operation];
    let origin: string;
    try {
      const base = new URL(context.baseUrl);
      if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password) throw new Error();
      origin = base.origin;
    } catch {
      return withRequestId(failure('RUNTIME_CONFIGURATION_ERROR', 'Invalid platform URL configuration', 500), requestId);
    }
    const url = new URL(route.path, origin);
    if (operation === 'history' || operation === 'operation_result') {
      const fields = operation === 'history' ? HISTORY_FIELDS : RESULT_FIELDS;
      for (const [field, value] of Object.entries(input)) {
        if (!fields.has(field) || (value != null && typeof value !== 'string' && typeof value !== 'number')) {
          return withRequestId(failure('BAD_REQUEST', 'Unsupported query argument', 400), requestId);
        }
        if (value != null) url.searchParams.set(field, String(value));
      }
    }
    if (context.signal?.aborted) {
      return withRequestId(failure('REQUEST_CANCELLED', 'Request was cancelled before dispatch', 499), requestId);
    }
    let request: Request;
    try {
      request = new Request(url, {
        method: route.method,
        headers: {
          authorization: context.authorization,
          'x-request-id': requestId,
          ...(route.method === 'POST' ? { 'content-type': 'application/json' } : {}),
        },
        ...(route.method === 'POST' ? { body: JSON.stringify(input) } : {}),
        ...(context.signal ? { signal: context.signal } : {}),
      });
    } catch {
      return withRequestId(failure('BAD_REQUEST', 'Arguments cannot be encoded as a runtime request', 400), requestId);
    }
    const disabled = deps.requireRuntimeEnabled(route.path, request);
    if (disabled) return withRequestId(disabled, requestId);
    try {
      if (operation === 'detail' && deps.requireClaimedDetailAgent) {
        const denied = await deps.requireClaimedDetailAgent(request);
        if (denied) return withRequestId(denied, requestId);
      }
      if (context.signal?.aborted) {
        return withRequestId(failure('REQUEST_CANCELLED', 'Request was cancelled before dispatch', 499), requestId);
      }
      // Call the complete route handler. This preserves its state checks,
      // timeout policy, database gate, audit, and response/error contract.
      return withRequestId(await deps.handlers[operation](request), requestId);
    } catch {
      // Do not echo an exception that could contain authorization or payloads.
      // Cancellation/transport failure after dispatch is never proof of rollback.
      return withRequestId(failure(
        'RUNTIME_OPERATION_FAILED', 'Runtime operation failed; reconcile before resubmission', 503, true
      ), requestId);
    }
  };
}
