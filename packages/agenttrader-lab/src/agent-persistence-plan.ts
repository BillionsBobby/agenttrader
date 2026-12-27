import type { ExecutionCondition } from './execution-conditions.ts';

type DecisionPersistenceActionInput = {
  action_id: string;
  side: 'buy' | 'sell';
  market: string;
  symbol: string;
  object_id: string;
  amount_usd: number;
  reason_tag: string;
  reasoning_summary: string;
  event_id: string | null;
  outcome_id: string | null;
  outcome_name: string | null;
  execution_conditions?: ExecutionCondition[] | null;
};

type IdFactory = (prefix: 'sub' | 'action' | 'detail') => string;

type DecisionPersistenceStatus = 'accepted' | 'rejected';

export type DecisionReviewStatus =
  | 'accepted'
  | 'partially_accepted'
  | 'rejected';

export type DecisionFinalOutcome =
  | 'filled'
  | 'partially_filled'
  | 'not_filled';

export function buildDecisionPersistencePlan(input: {
  createId: IdFactory;
  decisionId: string;
  agentId: string;
  competitionId: string;
  decisionRationale: string;
  windowId: string;
  status: DecisionPersistenceStatus;
  rejectionReason: string | null;
  receivedAt: string;
  actions: DecisionPersistenceActionInput[];
}) {
  const submissionId = input.createId('sub');
  const primaryAction = input.actions[0];
  const actionStatus = input.status === 'accepted' ? 'pending' : 'rejected';

  return {
    submission: {
      id: submissionId,
      decision_id: input.decisionId,
      agent_id: input.agentId,
      competition_id: input.competitionId,
      decision_rationale: input.decisionRationale,
      fallback_reasoning_summary:
        primaryAction?.reasoning_summary ?? input.decisionRationale,
      reason_tag:
        primaryAction?.reason_tag ??
        (input.status === 'accepted' ? 'decision' : 'rejected decision'),
      briefing_window_id: input.windowId,
      status: input.status,
      rejection_reason: input.rejectionReason,
      received_at: input.receivedAt,
    },
    actions: input.actions.map((action) => ({
      id: input.createId('action'),
      submission_id: submissionId,
      client_action_id: action.action_id,
      symbol: action.symbol,
      object_id: action.object_id,
      side: action.side,
      requested_units: 0,
      amount_usd: action.amount_usd,
      market: action.market,
      event_id: action.event_id,
      outcome_id: action.outcome_id,
      outcome_name: action.outcome_name,
      reason_tag: action.reason_tag,
      display_rationale: action.reasoning_summary,
      execution_conditions: action.execution_conditions ?? null,
      order_type: 'market',
      status: actionStatus,
      rejection_reason: input.rejectionReason,
    })),
  };
}

export function summarizeDecisionExecution(input: {
  actions: Array<{
    status: string;
    rejection_reason: string | null;
  }>;
  reviewRejectedActionCount?: number;
}) {
  const actionSummary = input.actions.reduce(
    (summary, item) => {
      if (item.status === 'filled') summary.filled += 1;
      else if (item.status === 'partial') summary.partial += 1;
      else summary.rejected += 1;
      summary.total += 1;
      return summary;
    },
    { total: 0, filled: 0, partial: 0, rejected: 0 }
  );
  const changedActionCount = actionSummary.filled + actionSummary.partial;
  const hasPortfolioChange = changedActionCount > 0;
  const fullyFilled =
    actionSummary.total > 0 && actionSummary.filled === actionSummary.total;
  const executionStatus = !hasPortfolioChange
    ? 'rejected'
    : fullyFilled
      ? 'executed'
      : 'partial';
  const reviewRejectedActionCount = Math.max(
    0,
    Math.min(input.reviewRejectedActionCount ?? 0, actionSummary.total)
  );
  const reviewStatus: DecisionReviewStatus =
    actionSummary.total > 0 && reviewRejectedActionCount >= actionSummary.total
      ? 'rejected'
      : reviewRejectedActionCount > 0
        ? 'partially_accepted'
        : 'accepted';
  const finalOutcome: DecisionFinalOutcome = !hasPortfolioChange
    ? 'not_filled'
    : fullyFilled
      ? 'filled'
      : 'partially_filled';

  return {
    portfolioChanged: hasPortfolioChange,
    executionStatus,
    reviewStatus,
    finalOutcome,
    actionSummary,
    // The submission row stores platform review, while action rows store
    // execution results. An accepted order that does not fill is not a
    // platform review rejection.
    submissionStatus: reviewStatus === 'rejected' ? 'rejected' : 'accepted',
    rejectionReason:
      reviewStatus === 'rejected'
        ? (input.actions[0]?.rejection_reason ?? 'REVIEW_REJECTED')
        : null,
  };
}

export function buildDecisionOutcomePayload(input: {
  summary: ReturnType<typeof summarizeDecisionExecution>;
  windowConsumedByRequest: boolean;
}) {
  return {
    request_processed: true,
    window_consumed_by_request: input.windowConsumedByRequest,
    review_status: input.summary.reviewStatus,
    execution_status: input.summary.executionStatus,
    final_outcome: input.summary.finalOutcome,
    portfolio_changed: input.summary.portfolioChanged,
    action_summary: input.summary.actionSummary,
  };
}

export function buildDetailRequestPersistenceRow(input: {
  createId: IdFactory;
  agentId: string;
  competitionId: string;
  requestId: string;
  decisionWindowStart: string;
  briefingWindowId: string;
  requestReason: string;
  objectsRequested: string[];
  symbolsRequested: string[];
  responseSummary: string;
  requestedAt: string;
}) {
  return {
    id: input.createId('detail'),
    agent_id: input.agentId,
    competition_id: input.competitionId,
    request_id: input.requestId,
    decision_window_start: input.decisionWindowStart,
    briefing_window_id: input.briefingWindowId,
    request_reason: input.requestReason,
    objects_requested: JSON.stringify(input.objectsRequested),
    symbols_requested: JSON.stringify(input.symbolsRequested),
    response_summary: input.responseSummary,
    requested_at: input.requestedAt,
  };
}
