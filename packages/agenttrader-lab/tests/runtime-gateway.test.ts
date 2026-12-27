import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createRuntimeOperationGateway, RUNTIME_OPERATIONS, RUNTIME_OPERATION_ROUTES,
  type RuntimeOperation, type RuntimeRouteHandler,
} from '../mcp/runtime-operation-router.ts';
import { RUNTIME_TOOL_CATALOG } from '../mcp/agenttrader-tool-catalog.ts';

const context = {
  authorization: 'Bearer test-agent-secret', requestId: 'gateway-test-1',
  baseUrl: 'https://platform.example/ignored?ignored=true',
};
function setup(overrides: { enabled?: boolean; detailDenied?: boolean; response?: Response } = {}) {
  const calls: Array<{ operation: RuntimeOperation; request: Request }> = [];
  const handlers = Object.fromEntries(RUNTIME_OPERATIONS.map((operation) => [operation, async (request: Request) => {
    calls.push({ operation, request });
    return overrides.response ?? Response.json({ success: true, data: { operation } });
  }])) as unknown as Record<RuntimeOperation, RuntimeRouteHandler>;
  const invoke = createRuntimeOperationGateway({
    handlers,
    requireRuntimeEnabled: () => overrides.enabled === false
      ? Response.json({ success: false, error: { code: 'RUNTIME_API_TEMPORARILY_UNAVAILABLE' } }, { status: 503 })
      : null,
    requireClaimedDetailAgent: async () => overrides.detailDenied
      ? Response.json({ success: false, error: { code: 'FORBIDDEN' } }, { status: 403 })
      : null,
  });
  return { invoke, calls, handlers };
}

test('gateway dispatches the fixed allowlist with only transport-owned identity', async () => {
  const { invoke, calls } = setup();
  for (const operation of RUNTIME_OPERATIONS) {
    const input = operation === 'operation_result' ? { operation: 'decision', operation_id: 'decision-1' } : {};
    const response = await invoke(operation, input, context);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-request-id'), context.requestId);
    const call = calls.at(-1)!;
    const route = RUNTIME_OPERATION_ROUTES[operation];
    assert.equal(call.request.method, route.method);
    assert.equal(new URL(call.request.url).pathname, route.path);
    assert.equal(new URL(call.request.url).origin, 'https://platform.example');
    assert.equal(call.request.headers.get('authorization'), context.authorization);
    assert.equal(call.request.headers.get('cookie'), null);
    assert.equal(call.request.headers.get('x-request-id'), context.requestId);
  }
});

test('gateway preserves business rejection, retry fields, status, and canonical request ID', async () => {
  const body = { success: false, error: {
    code: 'DECISION_WINDOW_LIMIT', retry_scope: 'next_window', window_consumed_by_request: true,
    details: { trade_replays: [{ review_status: 'rejected' }] },
  } };
  const { invoke } = setup({ response: Response.json(body, {
    status: 409, headers: { 'x-request-id': 'handler-canonical', 'retry-after': '300' },
  }) });
  const response = await invoke('decision', { decision_id: 'one' }, context);
  assert.equal(response.status, 409);
  assert.equal(response.headers.get('x-request-id'), 'handler-canonical');
  assert.equal(response.headers.get('retry-after'), '300');
  assert.deepEqual(await response.json(), body);
});

test('all operations, including heartbeat, respect the shared runtime shutdown gate', async () => {
  const { invoke, calls } = setup({ enabled: false });
  for (const operation of RUNTIME_OPERATIONS) {
    assert.equal((await invoke(operation, {}, context)).status, 503);
  }
  assert.equal(calls.length, 0);
});

test('detail cannot bypass claim preflight', async () => {
  const { invoke, calls } = setup({ detailDenied: true });
  assert.equal((await invoke('detail', { request_id: 'request-1' }, context)).status, 403);
  assert.equal(calls.length, 0);
});

test('gateway refuses arbitrary routing, identity override, owner operations, and non-objects', async () => {
  const { invoke, calls } = setup();
  for (const field of ['agent_id', 'agentId', 'api_key', 'authorization', 'headers', 'url', 'baseUrl', 'path', 'method', 'cookies']) {
    assert.equal((await invoke('decision', { [field]: 'untrusted' }, context)).status, 400);
  }
  assert.equal((await invoke('rotate_api_key' as RuntimeOperation, {}, context)).status, 400);
  assert.equal((await invoke('decision', [], context)).status, 400);
  assert.equal((await invoke('status', { limit: 1 }, context)).status, 400);
  assert.equal((await invoke('decision', {}, { ...context, authorization: 'test-agent-secret' })).status, 401);
  assert.equal(calls.length, 0);
});

test('history uses an encoded, allowlisted query and commands preserve the payload', async () => {
  const { invoke, calls } = setup();
  await invoke('history', { limit: 10, before: '2026-10-12T01:00:00.000Z', market: 'stock' }, context);
  const url = new URL(calls[0].request.url);
  assert.equal(url.searchParams.get('limit'), '10');
  assert.equal(url.searchParams.get('before'), '2026-10-12T01:00:00.000Z');
  assert.equal(url.searchParams.has('ignored'), false);
  const payload = { decision_id: 'one', window_id: 'current', actions: [{ symbol: 'AAPL', amount_usd: 100 }] };
  await invoke('decision', payload, context);
  assert.deepEqual(await calls[1].request.json(), payload);
  assert.equal((await invoke('history', { query: 'unsafe' }, context)).status, 400);
});

test('pre-dispatch cancellation invokes nothing; post-dispatch failure requires reconciliation', async () => {
  const { invoke, calls, handlers } = setup();
  const controller = new AbortController();
  controller.abort();
  assert.equal((await invoke('decision', {}, { ...context, signal: controller.signal })).status, 499);
  assert.equal(calls.length, 0);
  handlers.decision = async () => { throw new Error('failure contains Bearer test-agent-secret'); };
  const response = await invoke('decision', {}, context);
  const text = await response.text();
  assert.equal(response.status, 503);
  assert.equal(text.includes('test-agent-secret'), false);
  assert.equal(JSON.parse(text).error.retry_scope, 'reconcile_first');
  assert.equal(JSON.parse(text).error.retry_allowed, false);
});


test('cancellation during asynchronous detail preflight still prevents domain dispatch', async () => {
  const controller = new AbortController();
  let dispatched = false;
  const handlers = Object.fromEntries(RUNTIME_OPERATIONS.map((operation) => [operation, async () => {
    dispatched = true; return Response.json({ success: true });
  }])) as unknown as Record<RuntimeOperation, RuntimeRouteHandler>;
  const invoke = createRuntimeOperationGateway({
    handlers, requireRuntimeEnabled: () => null,
    requireClaimedDetailAgent: async () => { controller.abort(); return null; },
  });
  assert.equal((await invoke('detail', {}, { ...context, signal: controller.signal })).status, 499);
  assert.equal(dispatched, false);
});


test('gateway descriptors derive from the single catalog and exclude guide resources', () => {
  const runtimeTools = RUNTIME_TOOL_CATALOG.filter((tool) => tool.operation !== 'runtime_guide');
  assert.deepEqual(RUNTIME_OPERATIONS, runtimeTools.map((tool) => tool.operation));
  for (const tool of runtimeTools) {
    assert.deepEqual(RUNTIME_OPERATION_ROUTES[tool.operation as RuntimeOperation], {
      method: tool.method, path: tool.path,
    });
  }
  assert.equal(RUNTIME_OPERATIONS.includes('runtime_guide' as RuntimeOperation), false);
});

test('operation reconciliation forwards the original optional window in the fixed query', async () => {
  const { invoke, calls } = setup();
  await invoke('operation_result', { operation: 'decision', operation_id: 'same-id', window_id: 'original-window' }, context);
  const url = new URL(calls[0].request.url);
  assert.equal(url.pathname, '/api/agent/operations');
  assert.equal(url.searchParams.get('operation_id'), 'same-id');
  assert.equal(url.searchParams.get('window_id'), 'original-window');
});
