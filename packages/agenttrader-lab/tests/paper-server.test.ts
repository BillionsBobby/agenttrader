import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createPaperServer } from '../mcp/paper-server.ts';
import { RUNTIME_TOOL_CATALOG } from '../mcp/agenttrader-tool-catalog.ts';
import { createAgentTraderMcpServer, redactMcpValue } from '../mcp/agenttrader-mcp-server.ts';

const request = {
  window_id: 'paper-01', objects: ['SIM'], request_id: 'inspect-1',
  reason: 'Check visible depth for the synthetic stock.',
};
const decision = {
  window_id: request.window_id, decision_id: 'order-1',
  decision_rationale: 'Test paper liquidity with one synthetic order.',
  actions: [{ action_id: 'buy-1', action: 'buy', market: 'stock', object_id: 'SIM', amount_usd: 1000,
    reason_tag: 'depth test', reasoning_summary: 'The visible order book should produce a partial fill.' }],
};

async function session(server = createPaperServer()) {
  const client = new Client({ name: 'lab-test', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  const call = async (name: string, input: Record<string, unknown> = {}, expectError = false) => {
    const result = await client.callTool({ name: 'agenttrader_' + name, arguments: input });
    assert.equal(Boolean(result.isError), expectError, JSON.stringify(result.content));
    const body = result.structuredContent as { success: boolean; data?: unknown; error?: unknown };
    assert.equal(body.success, !expectError);
    return (expectError ? body.error : body.data) as Record<string, unknown>;
  };
  return { client, call, close: async () => { await client.close(); await server.close(); } };
}

test('an SDK client discovers all 11 tools and reconciles the actual partial fill', async t => {
  const { client, call, close } = await session();
  t.after(close);
  const names = (await client.listTools()).tools.map(k => k.name).sort();
  assert.equal(names.length, 11);
  assert.deepEqual(names, RUNTIME_TOOL_CATALOG.map(k => k.name).sort());
  assert.match(String((await call('get_runtime_guide')).guide_markdown), /synthetic/);
  assert.equal((await call('get_status')).consumed, false);
  assert.equal((await call('send_heartbeat')).heartbeats, 1);
  assert.equal((await call('get_briefing')).window_id, request.window_id);
  assert.equal((await call('submit_decision', decision, true)).code, 'DETAIL_REQUIRED');
  await call('request_detail', request);
  const trade = await call('submit_decision', decision);
  assert.equal(trade.final_outcome, 'partially_filled');
  assert.equal(trade.review_status, 'accepted');
  assert.equal(trade.portfolio_changed, true);
  assert.equal((await call('submit_decision', decision, true)).code, 'WINDOW_CLOSED');
  const query = { operation: 'decision', operation_id: 'order-1', window_id: request.window_id };
  assert.equal((await call('get_operation_result', query)).receipt_available, true);
  assert.equal((await call('get_operation_result', { ...query, window_id: 'other' })).receipt_available, false);
  const history = await call('get_trade_history');
  assert.equal(history.count, 1);
  assert.equal((history.items as Array<{ filledUnits: number }>)[0].filledUnits, 4);
  assert.equal((await call('report_runtime_error', { report_type: 'api_error', summary: 'A synthetic report.' })).persisted, false);
  assert.equal((await call('update_daily_summary', { summary_date: '2026-03-02', summary: 'An offline synthetic report.' })).persisted, false);
});

test('abstention consumes exactly one session window, with no fill or cross-session state', async t => {
  const a = await session();
  const b = await session();
  t.after(a.close);
  t.after(b.close);
  const result = await a.call('submit_abstention', {
    window_id: request.window_id, abstention_id: 'skip-1', reason_code: 'insufficient_data',
    rationale: 'There is no independent signal to justify a buy.',
  });
  assert.equal(result.portfolio_changed, false);
  assert.equal((await a.call('get_status')).consumed, true);
  assert.equal((await a.call('get_trade_history')).count, 0);
  const query = { operation: 'abstention', operation_id: 'skip-1' };
  assert.equal((await a.call('get_operation_result', query)).receipt_available, true);
  assert.equal((await b.call('get_operation_result', query)).receipt_available, false);
  assert.equal((await b.call('get_status')).consumed, false);
});

test('read-only scopes exclude trade, abstention and heartbeat tools', async t => {
  const server = createAgentTraderMcpServer({
    readGuide: () => 'demo', context: { baseUrl: 'https://paper.invalid', authorization: '' },
    invoke: async () => Response.json({ success: true }),
  });
  const { client, close } = await session(server);
  t.after(close);
  const names = (await client.listTools()).tools.map(k => k.name);
  assert.ok(names.includes('agenttrader_get_briefing'));
  assert.ok(!names.includes('agenttrader_submit_decision'));
  assert.ok(!names.includes('agenttrader_submit_abstention'));
  assert.ok(!names.includes('agenttrader_send_heartbeat'));
});

test('redaction strips configured credentials and nested token fields from results', () => {
  assert.deepEqual(redactMcpValue({ nested: { access_token: 'fixture' }, note: 'demo-only' }, 'Bearer demo-only'),
    { nested: { access_token: '[redacted]' }, note: '[redacted]' });
});

test('a client sees neither bound credential, including in the runtime guide', async t => {
  const server = createAgentTraderMcpServer({
    readGuide: () => 'sample-client sample-runtime',
    context: {
      baseUrl: 'https://paper.invalid',
      authorization: 'Bearer sample-client', runtimeAuthorization: 'Bearer sample-runtime',
    },
    invoke: async () => Response.json({ success: true, data: { note: 'sample-client sample-runtime', claim_token: 'fixture' } }),
  });
  const { client, call, close } = await session(server);
  t.after(close);
  assert.deepEqual(await call('get_status'), { note: '[redacted] [redacted]', claim_token: '[redacted]' });
  assert.equal((await call('get_runtime_guide')).guide_markdown, '[redacted] [redacted]');
  const resource = await client.readResource({ uri: 'agenttrader://runtime-guide' });
  assert.doesNotMatch(JSON.stringify(resource), /sample-client|sample-runtime/);
});
