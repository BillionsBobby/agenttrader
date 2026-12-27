import { parseExecutionConditions } from '../src/execution-conditions.ts';
import {
  parseOperationResultQuery, reconcileAgentOperation,
  type ObservedAbstention, type ObservedDecision, type ObservedDetail,
} from '../src/agent-operation-reconciliation.ts';
import { PAPER_LIMIT_USD, simulateWindow, START, SYMBOL } from '../src/simulation.ts';
import { createAgentTraderMcpServer, type McpRuntimeInvoker } from './agenttrader-mcp-server.ts';

const WINDOW = 'paper-01';
const AGENT = 'paper-agent';
const QUOTE = { ask: 100, availableUnits: 4 };
const GUIDE = [
  'Local exercise. One synthetic SIM stock window per process. Use invented IDs and text only.',
  'Call get_briefing, then request_detail with objects ["SIM"] and the returned window_id.',
  'Submit one SIM buy (amount_usd, market stock, object_id SIM), or abstain.',
  'Use a stable operation ID to check the receipt. An accepted order can fill only partially.',
  'Reports are acknowledged and discarded. Restart the process for a new exercise.',
].join('\n');

function fail(code: string, message: string, status = 400) {
  return Response.json({ success: false, error: { code, message }, meta: { mode: 'paper' } }, { status });
}
const envelope = (data: unknown) => ({ success: true, data, meta: { mode: 'paper' } });
const ok = (data: unknown) => Response.json(envelope(data));
const validId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);

// Each connection owns a new in-memory window. This adapter never calls a provider or a web route.
export function createPaperRuntime(): McpRuntimeInvoker {
  const details = new Map<string, ObservedDetail>();
  let decision: ObservedDecision | undefined;
  let abstention: ObservedAbstention | undefined;
  let heartbeats = 0;
  return async (operation, input) => {
    const consumed = Boolean(decision || abstention);
    const state = { agent: AGENT, window_id: WINDOW, consumed, heartbeats };
    switch (operation) {
      case 'status': return ok(state);
      case 'heartbeat': return ok({ ...state, heartbeats: ++heartbeats });
      case 'briefing': return ok({ ...state, symbol: SYMBOL, market: 'stock', max_buy_usd: PAPER_LIMIT_USD });
      case 'daily_summary':
      case 'error_report': return ok({ acknowledged: true, persisted: false });
      case 'history': {
        const when = input.before == null ? Infinity : Date.parse(String(input.before));
        if (Number.isNaN(when)) return fail('INVALID_TIME', 'Supply an ISO timestamp.');
        const items = (decision?.actions ?? []).filter(a => a.executionId && when > Date.parse(START)
          && (!input.market || a.market === input.market) && (!input.status || a.status === input.status));
        return ok({ items, count: items.length });
      }
      case 'operation_result': {
        const query = parseOperationResultQuery(input);
        if (!query.ok) return fail('INVALID_QUERY', query.message);
        const matches = (agent: string, windowId?: string) => agent === AGENT && (!windowId || windowId === WINDOW);
        return ok(await reconcileAgentOperation(AGENT, query.value, {
          readDecisions: async (agent, id, window) =>
            matches(agent, window) && decision?.decisionId === id ? [decision] : [],
          readAbstentions: async (agent, id, window) =>
            matches(agent, window) && abstention?.abstentionId === id ? [abstention] : [],
          readDetails: async (agent, id, window) => {
            const row = details.get(id);
            return matches(agent, window) && row ? [row] : [];
          },
        }));
      }
    }
    if (input.window_id !== WINDOW) return fail('WINDOW_MISMATCH', 'Use the current briefing window.');
    if (consumed) return fail('WINDOW_CLOSED', 'Query the original operation ID. Restart for a fresh exercise.', 409);
    if (operation === 'detail') {
      const id = input.request_id;
      if (!validId(id) || !Array.isArray(input.objects) || input.objects.length !== 1 || input.objects[0] !== SYMBOL
        || (input.market != null && input.market !== 'stock')) return fail('INVALID_DETAIL', 'Use one SIM stock and a short request ID.');
      if (details.has(id)) return Response.json(details.get(id)?.recordedResponse);
      if (details.size >= 5) return fail('DETAIL_LIMIT', 'At most five distinct requests per exercise.');
      const data = { request_id: id, window_id: WINDOW, object_id: SYMBOL, quote: QUOTE };
      details.set(id, { detailId: id, requestId: id, windowId: WINDOW, requestedAt: START, recordedResponse: envelope(data) });
      return ok(data);
    }
    if (input.thinking_ack != null) return fail('UNSUPPORTED', 'This session has no Thinking delivery.');
    if (operation === 'abstention') {
      const id = input.abstention_id;
      if (!validId(id) || typeof input.reason_code !== 'string') return fail('INVALID_ABSTENTION', 'Supply a short ID and reason.');
      const data = { abstention_id: id, window_id: WINDOW, reason_code: input.reason_code,
        portfolio_changed: false, window_consumed_by_request: true, final_outcome: 'no_trade' };
      abstention = { abstentionId: id, windowId: WINDOW, reasonCode: input.reason_code, createdAt: START, recordedResponse: envelope(data) };
      return ok(data);
    }
    if (operation !== 'decision') return fail('UNSUPPORTED', 'Unknown paper operation.');
    if (!details.size) return fail('DETAIL_REQUIRED', 'Inspect SIM before submitting a buy.');
    const id = input.decision_id;
    if (!validId(id) || !Array.isArray(input.actions) || input.actions.length !== 1)
      return fail('INVALID_DECISION', 'Supply a short ID and one action.');
    const action = input.actions[0];
    if (!validId(action?.action_id) || action.market !== 'stock' || action.object_id !== SYMBOL
      || (action.symbol != null && action.symbol !== SYMBOL) || action.action !== 'buy'
      || !Number.isFinite(action.amount_usd) || action.amount_usd < 0.01)
      return fail('UNSUPPORTED_ACTION', 'Only a synthetic SIM stock buy of at least one cent is supported.');
    const parsed = parseExecutionConditions(action.execution_conditions);
    if (!parsed.ok) return fail('INVALID_CONDITION', parsed.message);
    const { replay, outcome, units } = simulateWindow({
      id: WINDOW, ...QUOTE, choice: { kind: 'buy', amountUsd: action.amount_usd,
        actionId: action.action_id, conditions: parsed.value ?? undefined },
    });
    if (!replay || !outcome) return fail('UNCONFIRMED', 'No execution result is available.', 500);
    const result = replay.systemExecutedOrBlocked;
    const data = { decision_id: id, window_id: WINDOW, ...outcome, replay };
    decision = {
      submissionId: replay.submissionId, decisionId: id, windowId: WINDOW, status: replay.systemChecked.status,
      rejectionReason: replay.systemChecked.rejectionReason, receivedAt: START, recordedResponse: envelope(data),
      actions: [{
        actionId: action.action_id, market: 'stock', symbol: SYMBOL, side: 'buy', filledUnits: units,
        status: units ? result.executionStatus : 'rejected', executionId: units ? 'paper-fill' : null,
        rejectionReason: replay.systemChecked.rejectionReason ?? result.unfilledReason, fee: result.fee, fillPrice: result.fillPrice,
      }],
    };
    return ok(data);
  };
}

export function createPaperServer() {
  return createAgentTraderMcpServer({
    localPaper: true, invoke: createPaperRuntime(), readGuide: () => GUIDE,
    context: { authorization: '', scopes: ['agent:read', 'agent:operate', 'agent:trade'], baseUrl: 'https://paper.invalid' },
  });
}
