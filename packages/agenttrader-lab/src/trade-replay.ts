import type {
  GenerateTradeReplayInput,
  ReplayAuditStageV1,
  TradeReplayExecutionStatus,
  TradeReplayV1,
} from './contracts/trade-replay.ts';

const REPLAY_AUDIT_SOURCE_VERSION = 'replay_audit_chain_v0.1';

function inferRiskSignals(input: {
  rejectionReason: string | null;
  accountStatusAfter?: string | null;
}): string[] {
  const signals = new Set<string>();

  if (input.rejectionReason) {
    const rejectionReason = input.rejectionReason.toLowerCase();
    if (rejectionReason.includes('close_only')) {
      signals.add('close_only');
    }
    if (rejectionReason.includes('insufficient_funds')) {
      signals.add('cash_limit');
    }
    if (rejectionReason.includes('prediction_position_conflict')) {
      signals.add('prediction_position_conflict');
    }
    if (rejectionReason.includes('no_price_data')) {
      signals.add('stale_or_missing_market_data');
    }
    if (rejectionReason.includes('market_closed')) {
      signals.add('market_closed');
    }
    if (
      rejectionReason.includes('decision_window_limit') ||
      rejectionReason.includes('duplicate_decision')
    ) {
      signals.add('decision_window_limit');
    }
    if (rejectionReason.includes('buy_limit_exceeded')) {
      signals.add('buy_limit');
    }
    if (rejectionReason.includes('position_concentration_limit')) {
      signals.add('position_concentration');
    }
  }

  if (input.accountStatusAfter) {
    signals.add(`account_status:${input.accountStatusAfter}`);
  }

  return Array.from(signals);
}

function inferObservedSummary(input: GenerateTradeReplayInput): string | null {
  return (
    input.actionResult.reasoning_summary ??
    input.decisionSubmission.reasoningSummary ??
    input.decisionSubmission.decisionRationale ??
    null
  );
}

function inferOutcomeSummary(input: GenerateTradeReplayInput): string {
  if (input.actionResult.status === 'rejected') {
    return input.reviewStatus === 'rejected'
      ? `Platform review rejected the action: ${input.actionResult.rejection_reason ?? 'unknown reason'}.`
      : `Platform review accepted the action, but execution did not fill: ${input.actionResult.rejection_reason ?? 'unknown reason'}.`;
  }

  if (input.actionResult.status === 'partial') {
    return 'Action executed partially and remained within the current execution constraints.';
  }

  return 'Action executed successfully through the current paper trading path.';
}

function inferRiskCheckReasonCodes(input: GenerateTradeReplayInput): string[] {
  if (input.reviewStatus !== 'rejected' || !input.actionResult.rejection_reason) {
    return [];
  }

  return inferRiskSignals({
    rejectionReason: input.actionResult.rejection_reason,
    accountStatusAfter: input.accountStatusAfter ?? null,
  });
}

function inferPrimaryEventId(input: GenerateTradeReplayInput): string {
  return (
    input.primaryEventId ??
    input.actionResult.event_id ??
    `${input.agentId}:${input.submissionId}:${input.actionResult.action_id}`
  );
}

function inferSourceVersion(input: GenerateTradeReplayInput): string {
  return input.sourceVersion ?? REPLAY_AUDIT_SOURCE_VERSION;
}

function buildAuditChain(input: GenerateTradeReplayInput): ReplayAuditStageV1[] {
  const eventId = inferPrimaryEventId(input);
  const sourceVersion = inferSourceVersion(input);
  const timestamp = input.createdAt;
  const executionStatus = normalizeExecutionStatus(
    input.actionResult.status,
    input.reviewStatus
  );
  const riskCheckSummary =
    input.reviewStatus === 'rejected'
      ? `Platform review rejected the action: ${input.actionResult.rejection_reason ?? 'unknown reason'}.`
      : 'Risk and validity checks accepted the action for execution.';
  const executionSummary =
    executionStatus === 'blocked'
      ? `Execution was blocked with code ${input.actionResult.rejection_reason ?? 'unknown_reason'}.`
      : executionStatus === 'not_filled' || executionStatus === 'rejected'
        ? `Execution did not fill: ${input.actionResult.rejection_reason ?? 'unknown_reason'}.`
      : executionStatus === 'partial'
        ? 'Execution completed partially under current execution constraints.'
        : 'Execution completed successfully through the paper trading path.';

  return [
    {
      stage: 'briefing',
      eventId,
      agentId: input.agentId,
      windowId: input.windowId ?? null,
      timestamp,
      sourceVersion,
      summary:
        input.quoteSnapshotSummary ??
        inferObservedSummary(input),
    },
    {
      stage: 'detail_request',
      eventId,
      agentId: input.agentId,
      windowId: input.windowId ?? null,
      timestamp,
      sourceVersion,
      summary: input.actionResult.quote_source ?? null,
    },
    {
      stage: 'decision',
      eventId,
      agentId: input.agentId,
      windowId: input.windowId ?? null,
      timestamp,
      sourceVersion,
      summary:
        input.actionResult.reasoning_summary ??
        input.decisionSubmission.reasoningSummary ??
        input.decisionSubmission.decisionRationale ??
        null,
    },
    {
      stage: 'risk_check',
      eventId,
      agentId: input.agentId,
      windowId: input.windowId ?? null,
      timestamp,
      sourceVersion,
      summary: riskCheckSummary,
    },
    {
      stage: 'execution_or_rejection',
      eventId,
      agentId: input.agentId,
      windowId: input.windowId ?? null,
      timestamp,
      sourceVersion,
      summary: executionSummary,
    },
    {
      stage: 'account_state_and_trust_update',
      eventId,
      agentId: input.agentId,
      windowId: input.windowId ?? null,
      timestamp,
      sourceVersion,
      summary:
        input.trustUpdateReason ??
        inferOutcomeSummary(input),
    },
  ];
}

function normalizeExecutionStatus(
  status: GenerateTradeReplayInput['actionResult']['status'],
  reviewStatus: GenerateTradeReplayInput['reviewStatus']
): TradeReplayExecutionStatus {
  if (status === 'rejected') {
    return reviewStatus === 'rejected' ? 'blocked' : 'not_filled';
  }
  return status;
}

export function generateTradeReplayV1(
  input: GenerateTradeReplayInput
): TradeReplayV1 {
  const reviewStatus =
    input.reviewStatus ??
    (input.actionResult.status === 'rejected' ? 'rejected' : 'accepted');
  const normalizedInput = { ...input, reviewStatus };
  const riskSignals = inferRiskSignals({
    rejectionReason:
      reviewStatus === 'rejected' ? input.actionResult.rejection_reason : null,
    accountStatusAfter: input.accountStatusAfter ?? null,
  });
  const riskCheckReasonCodes = inferRiskCheckReasonCodes(normalizedInput);
  const primaryEventId = inferPrimaryEventId(input);
  const sourceVersion = inferSourceVersion(input);
  const auditChain = buildAuditChain(normalizedInput);

  return {
    schemaVersion: 'v1',
    objectView: 'public',
    replayId: input.replayId,
    agentId: input.agentId,
    primaryEventId,
    sourceVersion,
    submissionId: input.submissionId,
    windowId: input.windowId ?? null,
    actionId: input.actionResult.action_id,
    market: input.actionResult.market,
    symbol: input.actionResult.symbol,
    createdAt: input.createdAt,
    quoteSnapshotSummary: input.quoteSnapshotSummary ?? null,
    riskCheckReasonCodes,
    trustUpdateReason: input.trustUpdateReason ?? null,
    agentObserved: {
      summary: inferObservedSummary(input),
      marketScope: input.marketScope,
      quoteSource: input.actionResult.quote_source,
      quoteAtSubmission: input.actionResult.quote_at_submission,
    },
    agentIntended: {
      side: input.actionResult.action,
      requestedAmountUsd: input.actionResult.requested_amount_usd,
      requestedUnits: input.actionResult.requested_units,
      reasonTag:
        input.actionResult.reason_tag ?? input.decisionSubmission.reasonTag ?? null,
      reasoningSummary:
        input.actionResult.reasoning_summary ??
        input.decisionSubmission.reasoningSummary ??
        null,
      eventId: input.actionResult.event_id,
      outcomeId: input.actionResult.outcome_id,
      outcomeName: input.actionResult.outcome_name,
    },
    systemChecked: {
      status: reviewStatus,
      rejectionReason:
        reviewStatus === 'rejected' ? input.actionResult.rejection_reason : null,
      fillableNotionalUsdAtSubmission:
        input.actionResult.fillable_notional_usd_at_submission,
      liquidityModel: input.actionResult.liquidity_model,
      riskSignals,
    },
    systemExecutedOrBlocked: {
      executionStatus: normalizeExecutionStatus(
        input.actionResult.status,
        reviewStatus
      ),
      unfilledReason:
        input.actionResult.status === 'rejected' && reviewStatus === 'accepted'
          ? input.actionResult.rejection_reason
          : null,
      filledUnits: input.actionResult.filled_units,
      filledAmountUsd: input.actionResult.filled_amount_usd,
      fillPrice: input.actionResult.fill_price,
      fee: input.actionResult.fee,
      slippageBps: input.actionResult.slippage_bps,
      executionPath: input.actionResult.quote_source,
    },
    agentOutcome: {
      topTier: input.actionResult.top_tier,
      accountStatusAfter: input.accountStatusAfter ?? null,
      summary: inferOutcomeSummary(normalizedInput),
    },
    auditChain,
  };
}
