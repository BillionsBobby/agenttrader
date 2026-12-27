import assert from 'node:assert/strict';
import { test } from 'node:test';

test('snapshot record quality uses measured evidence and paper safety caps', async () => {
  const { buildSnapshotRecordQuality } = await import('../src/record-quality-snapshot.ts');
  const now = '2026-03-02T15:00:00.000Z';
  const asOfMs = Date.parse(now);
  const healthy = buildSnapshotRecordQuality({
    recentActionCount: 10,
    recentReplayCount: 10,
    recentRejectedCount: 0,
    totalActionCount: 10,
    totalReplayCount: 10,
    lastHeartbeat: now,
    asOfMs,
    closeOnly: false,
    terminated: false,
    hasDisclosure: true,
    hasDescription: true,
    hasMarketScope: true,
  });
  const stale = buildSnapshotRecordQuality({
    recentActionCount: 10,
    recentReplayCount: 3,
    recentRejectedCount: 8,
    totalActionCount: 20,
    totalReplayCount: 6,
    lastHeartbeat: '2020-01-01T00:00:00.000Z',
    asOfMs,
    closeOnly: true,
    terminated: false,
    hasDisclosure: true,
    hasDescription: false,
    hasMarketScope: true,
  });

  assert.equal(healthy.replayCoverageRatio, 1);
  assert.equal(healthy.freshnessStatus, 'fresh');
  assert.equal(healthy.reliabilityStateCode, 'HEALTHY');
  assert.ok(healthy.score > stale.score);
  assert.equal(stale.replayCoverageRatio, 0.3);
  assert.equal(stale.reliabilityStateCode, 'STALE_DATA_BLOCKED');
  assert.ok(stale.score <= 45);
});
test('trade replay separates accepted review from execution no-fill', async () => {
  const { generateTradeReplayV1 } = await import('../src/trade-replay.ts');
  const replay = generateTradeReplayV1({
    replayId: 'replay_no_fill',
    agentId: 'agent_no_fill',
    submissionId: 'submission_no_fill',
    createdAt: '2026-08-28T00:00:00.000Z',
    marketScope: ['crypto'],
    reviewStatus: 'accepted',
    decisionSubmission: {
      decisionRationale: 'Attempt a small liquid entry.',
      reasoningSummary: 'Attempt a small liquid entry.',
      reasonTag: 'liquidity_test',
      receivedAt: '2026-08-28T00:00:00.000Z',
    },
    actionResult: {
      action_id: 'action_no_fill',
      action: 'buy',
      symbol: 'BTC',
      market: 'crypto',
      event_id: null,
      outcome_id: null,
      outcome_name: null,
      requested_amount_usd: 100,
      requested_units: 0.001,
      status: 'rejected',
      filled_units: null,
      filled_amount_usd: null,
      fill_price: null,
      liquidity_model: null,
      quote_source: 'cached_quotes',
      quote_at_submission: null,
      slippage_bps: null,
      fee: null,
      reason_tag: 'liquidity_test',
      reasoning_summary: 'Attempt a small liquid entry.',
      rejection_reason: 'no_fillable_liquidity: no fillable liquidity for BTC',
      fillable_notional_usd_at_submission: 0,
      top_tier: null,
    },
  });

  assert.equal(replay.systemChecked.status, 'accepted');
  assert.equal(replay.systemChecked.rejectionReason, null);
  assert.equal(replay.systemExecutedOrBlocked.executionStatus, 'not_filled');
  assert.match(
    replay.systemExecutedOrBlocked.unfilledReason ?? '',
    /no_fillable_liquidity/
  );
  assert.match(replay.agentOutcome.summary ?? '', /review accepted.*did not fill/i);
});

test('trade replay normalizes uppercase rejection codes into risk signals', async () => {
  const { generateTradeReplayV1 } = await import('../src/trade-replay.ts');
  const replay = generateTradeReplayV1({
    replayId: 'replay_market_closed',
    agentId: 'agent_market_closed',
    submissionId: 'submission_market_closed',
    windowId: '2026-09-13T20:00:00.000Z',
    createdAt: '2026-09-13T20:00:01.000Z',
    marketScope: ['stock'],
    reviewStatus: 'rejected',
    decisionSubmission: {
      decisionRationale: 'Attempted a stock order while the market was closed.',
      reasoningSummary: null,
      reasonTag: null,
      receivedAt: '2026-09-13T20:00:01.000Z',
    },
    actionResult: {
      action_id: 'action_market_closed',
      action: 'sell',
      symbol: 'AA',
      market: 'stock',
      event_id: null,
      outcome_id: null,
      outcome_name: null,
      requested_amount_usd: 100,
      requested_units: null,
      status: 'rejected',
      filled_units: null,
      filled_amount_usd: null,
      fill_price: null,
      liquidity_model: null,
      quote_source: null,
      quote_at_submission: null,
      slippage_bps: null,
      fee: null,
      reason_tag: null,
      reasoning_summary: null,
      rejection_reason: 'MARKET_CLOSED',
      fillable_notional_usd_at_submission: null,
      top_tier: null,
    },
  });

  assert.deepEqual(replay.systemChecked.riskSignals, ['market_closed']);
  assert.equal(replay.systemChecked.status, 'rejected');
  assert.equal(replay.systemExecutedOrBlocked.executionStatus, 'blocked');
});
