import { buildDecisionOutcomePayload, summarizeDecisionExecution } from './agent-persistence-plan.ts';
import { executionConditionRejection, type ExecutionCondition } from './execution-conditions.ts';
import { estimateTopOfBookFillable, walkBook } from './order-book.ts';
import { generateTradeReplayV1 } from './trade-replay.ts';

export const PAPER_LIMIT_USD = 1200;
export const SYMBOL = 'SIM';
export const START = '2026-03-02T15:00:00.000Z';
export type Choice =
  | { kind: 'observe' }
  | { kind: 'abstain'; reason: string }
  | { kind: 'buy'; amountUsd: number; conditions?: ExecutionCondition[]; actionId?: string };

export type WindowInput = {
  id: string;
  ask: number;
  availableUnits: number;
  choice: Choice;
  timestamp?: string;
};

export type TraceEvent = {
  event_index: number;
  event_id: string;
  event_type: string;
  occurred_at: string;
  source_snapshot: Record<string, unknown>;
};

// A controlled, one-level book. Each window is independent, with no carryover or fees.
export function simulateWindow({ id, ask, availableUnits, choice, timestamp = START }: WindowInput) {
  if (!Number.isFinite(ask) || ask <= 0 || !Number.isFinite(availableUnits) ||
    availableUnits < 0 || !Number.isFinite(availableUnits * ask) || !Number.isFinite(Date.parse(timestamp))) {
    throw new RangeError('Invalid paper quote or time');
  }
  const agentId = 'paper-agent';
  const book = JSON.stringify({ asks: [{ price: ask, size: availableUnits }] });
  const quote = { last_price: ask, bid: Math.max(0, ask - 0.25), ask };
  const preview = estimateTopOfBookFillable({ side: 'buy', quotePrice: ask, depthSnapshot: book, quoteSize: availableUnits });
  const events: TraceEvent[] = [];
  const record = (kind: string, data: Record<string, unknown>) => {
    events.push({
      event_index: events.length, event_type: kind, event_id: id + '-' + events.length,
      occurred_at: new Date(Date.parse(timestamp) + events.length * 1000).toISOString(),
      source_snapshot: data,
    });
  };
  const trace = { trajectory_id: id, briefing_window_id: id, events, labels: [] };
  record('briefing_created', { symbol: SYMBOL, max_buy_usd: PAPER_LIMIT_USD });
  record('detail_returned', { ...quote, available_units: availableUnits });
  if (choice.kind === 'observe') return { trace, replay: null, outcome: null, units: 0 };
  if (choice.kind === 'abstain') {
    if (!choice.reason.trim()) throw new Error('Abstention needs a reason');
    record('decision_abstained', { reason_code: choice.reason });
    record('window_consumed', { window_id: id });
    return { trace, replay: null, outcome: { portfolio_changed: false, window_consumed_by_request: true } as const, units: 0 };
  }
  const amount = choice.amountUsd;
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(amount / ask)) {
    throw new RangeError('Invalid paper order');
  }
  const requested = amount / ask;
  const actionId = choice.actionId ?? id + '-buy';
  const reason = 'Test a paper buy against the visible book.';
  record('decision_submitted', { action_id: actionId, side: 'buy', amount_usd: amount, conditions: choice.conditions ?? [] });
  const rejected = amount > PAPER_LIMIT_USD;
  record(rejected ? 'action_rejected' : 'action_accepted', { action_id: actionId });
  const rejection = rejected ? 'BUY_LIMIT_EXCEEDED' : executionConditionRejection(choice.conditions, quote);
  const fill = walkBook({ side: 'buy', requestedUnits: rejection ? 0 : requested, quotePrice: ask, depthSnapshot: book });
  const units = fill.filledUnits;
  const status = units === 0 ? 'rejected' : units < requested ? 'partial' : 'filled';
  const rejectionReason = rejection ?? (units === 0 ? 'NO_FILLABLE_LIQUIDITY' : null);
  const summary = summarizeDecisionExecution({
    actions: [{ status, rejection_reason: rejectionReason }], reviewRejectedActionCount: rejected ? 1 : 0,
  });
  const outcome = buildDecisionOutcomePayload({ summary, windowConsumedByRequest: true });
  if (units > 0) record('execution_recorded', { action_id: actionId, status, filled_units: units, fill_price: fill.fillPrice });
  const replay = generateTradeReplayV1({
    replayId: id + '-replay', agentId, submissionId: id + '-submission', windowId: id,
    createdAt: new Date(Date.parse(timestamp) + events.length * 1000).toISOString(),
    marketScope: ['stock'], reviewStatus: rejected ? 'rejected' : 'accepted',
    decisionSubmission: { decisionRationale: reason, reasoningSummary: null, reasonTag: 'paper buy', receivedAt: events[2].occurred_at },
    actionResult: {
      action_id: actionId, action: 'buy', market: 'stock', symbol: SYMBOL,
      event_id: null, outcome_id: null, outcome_name: null,
      requested_amount_usd: amount, requested_units: requested, status,
      filled_units: units, filled_amount_usd: fill.fillableNotional, fill_price: units ? fill.fillPrice : null,
      liquidity_model: 'single_level', quote_source: 'synthetic', quote_at_submission: quote,
      slippage_bps: units ? 0 : null, fee: 0, reason_tag: 'paper buy', reasoning_summary: reason,
      rejection_reason: rejectionReason,
      fillable_notional_usd_at_submission: preview.estimatedFillableNotionalUsd ?? 0, top_tier: null,
    },
  });
  record('replay_created', {
    action_id: actionId, execution_status: replay.systemExecutedOrBlocked.executionStatus,
    rejection_reason: rejectionReason, portfolio_changed: outcome.portfolio_changed,
  });
  record('account_snapshot_recorded', { units, cash_delta_usd: -fill.fillableNotional });
  return { trace, replay, outcome, units };
}
