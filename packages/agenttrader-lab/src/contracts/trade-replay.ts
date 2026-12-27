import type { AgentAccountMarket } from './agent-account.ts';

export type TradeReplayExecutionStatus =
  | 'filled'
  | 'partial'
  | 'not_filled'
  | 'rejected'
  | 'blocked';

export type ReplayAuditStageName =
  | 'briefing'
  | 'detail_request'
  | 'decision'
  | 'risk_check'
  | 'execution_or_rejection'
  | 'account_state_and_trust_update';

export type ReplayAuditStageV1 = {
  stage: ReplayAuditStageName;
  eventId: string;
  agentId: string;
  windowId: string | null;
  timestamp: string;
  sourceVersion: string;
  summary: string | null;
};

export type TradeReplayV1 = {
  schemaVersion: 'v1';
  objectView: 'public';
  replayId: string;
  agentId: string;
  primaryEventId: string;
  sourceVersion: string;
  submissionId: string;
  windowId: string | null;
  actionId: string;
  market: AgentAccountMarket;
  symbol: string;
  createdAt: string;
  quoteSnapshotSummary: string | null;
  riskCheckReasonCodes: string[];
  trustUpdateReason: string | null;
  agentObserved: {
    summary: string | null;
    marketScope: AgentAccountMarket[];
    quoteSource: string | null;
    quoteAtSubmission: unknown;
  };
  agentIntended: {
    side: 'buy' | 'sell';
    requestedAmountUsd: number;
    requestedUnits: number | null;
    reasonTag: string | null;
    reasoningSummary: string | null;
    eventId: string | null;
    outcomeId: string | null;
    outcomeName: string | null;
  };
  systemChecked: {
    status: 'accepted' | 'rejected';
    rejectionReason: string | null;
    fillableNotionalUsdAtSubmission: number | null;
    liquidityModel: string | null;
    riskSignals: string[];
  };
  systemExecutedOrBlocked: {
    executionStatus: TradeReplayExecutionStatus;
    unfilledReason: string | null;
    filledUnits: number | null;
    filledAmountUsd: number | null;
    fillPrice: number | null;
    fee: number | null;
    slippageBps: number | null;
    executionPath: string | null;
  };
  agentOutcome: {
    topTier: string | null;
    accountStatusAfter: string | null;
    summary: string | null;
  };
  auditChain: ReplayAuditStageV1[];
};

export type GenerateTradeReplayInput = {
  replayId: string;
  agentId: string;
  primaryEventId?: string | null;
  sourceVersion?: string | null;
  submissionId: string;
  windowId?: string | null;
  createdAt: string;
  marketScope: AgentAccountMarket[];
  reviewStatus?: 'accepted' | 'rejected';
  quoteSnapshotSummary?: string | null;
  trustUpdateReason?: string | null;
  decisionSubmission: {
    decisionRationale: string | null;
    reasoningSummary: string | null;
    reasonTag: string | null;
    receivedAt: string | null;
  };
  actionResult: {
    action_id: string;
    action: 'buy' | 'sell';
    symbol: string;
    market: AgentAccountMarket;
    event_id: string | null;
    outcome_id: string | null;
    outcome_name: string | null;
    requested_amount_usd: number;
    requested_units: number | null;
    status: 'filled' | 'partial' | 'rejected';
    filled_units: number | null;
    filled_amount_usd: number | null;
    fill_price: number | null;
    liquidity_model: string | null;
    quote_source: string | null;
    quote_at_submission: unknown;
    slippage_bps: number | null;
    fee: number | null;
    reason_tag: string | null;
    reasoning_summary: string | null;
    rejection_reason: string | null;
    fillable_notional_usd_at_submission: number | null;
    top_tier: string | null;
  };
  accountStatusAfter?: string | null;
};
