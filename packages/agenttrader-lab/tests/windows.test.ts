import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixtures } from '../examples/windows.ts';
import { reviewWindows } from '../examples/reflection.ts';
import { simulateWindow } from '../src/simulation.ts';
import { buildEvaluationSample, buildTrajectoryEvaluationPack } from '../src/trajectory-evaluation-pack.ts';
import { walkBook } from '../src/order-book.ts';

const results = fixtures().map(simulateWindow);
const pack = buildTrajectoryEvaluationPack(results.map(item => item.trace));

test('the six sandboxes cover five explicit outcomes and one observation-only control', () => {
  assert.deepEqual(pack.samples.map(s => s.sample_class), [
    'filled', 'partially_filled', 'action_rejected', 'execution_not_filled', 'no_trade', 'context_only_unverified',
  ]);
  assert.deepEqual(results.map(r => r.units), [10, 4, 0, 0, 0, 0]);
  assert.deepEqual(pack.quality_summary.showcase_coverage.missing_classes, []);
  assert.equal(results[1].replay?.auditChain.length, 6);
  assert.equal(results[1].replay?.systemExecutedOrBlocked.filledAmountUsd, 400);
  assert.equal(results[2].replay?.systemChecked.status, 'rejected');
  assert.equal(results[3].replay?.systemChecked.status, 'accepted');
  assert.equal(results[3].replay?.systemExecutedOrBlocked.unfilledReason, 'EXECUTION_CONDITION_FAILED');
  assert.equal(results[3].outcome?.portfolio_changed, false);
});

test('an explicit abstention is observed evidence, but a quiet window remains unknown', () => {
  const skip = pack.samples[4].actual_output;
  assert.equal(skip.decision_type, 'decision_abstained');
  assert.equal(skip.evidence_status, 'observed');
  assert.deepEqual(skip.decision, { reason_code: 'insufficient_data' });
  assert.equal(pack.samples[5].actual_output.evidence_status, 'missing_decision');
  assert.equal(pack.samples[5].actual_output.decision, null);
  assert.throws(() => buildEvaluationSample({ trajectory_id: 'mixed',
    events: [{ event_type: 'decision_submitted' }, { event_type: 'decision_abstained' }] }), /abstention/);
});

test('the blind task sees only pre-decision inputs and never an unrelated replay', () => {
  const sample = buildEvaluationSample({
    trajectory_id: 'isolated', evaluation_focus: { scope: 'action', action_id: 'A', replay_id: 'missing' },
    events: [
      { event_index: 0, event_type: 'briefing_created', payload: { ask: 100 } },
      { event_index: 1, event_type: 'decision_submitted', payload: { id: 'A' } },
      { event_index: 2, event_type: 'detail_returned', payload: { ask: 101 } },
      { event_index: 3, event_type: 'replay_created', action_id: 'B', payload: { execution_status: 'filled' } },
    ],
  });
  assert.equal(sample.data_dependencies.length, 1);
  assert.deepEqual(sample.data_dependencies[0].value, { ask: 100 });
  assert.equal(sample.actual_output.replay, null);
});

test('changing only the available size changes the fill, never the submitted notional', () => {
  for (const n of [0, 1, 3.25, 4, 10, 11, 1000]) {
    const { replay, units } = simulateWindow({ ...fixtures()[1], availableUnits: n });
    assert.equal(units, Math.min(n, 10));
    assert.equal(replay?.agentIntended.requestedAmountUsd, 1000);
  }
});

test('malformed books do not manufacture liquidity and levels execute at the best price first', () => {
  const order = { side: 'buy' as const, requestedUnits: 3, quotePrice: 100 };
  for (const depthSnapshot of [null, '{', '{}', '{"asks":[{"price":0,"size":10}]}'])
    assert.equal(walkBook({ ...order, depthSnapshot }).filledUnits, 0);
  const depthSnapshot = JSON.stringify({ asks: [{ price: 101, size: 4 }, { price: 100, size: 2 }] });
  assert.equal(walkBook({ ...order, depthSnapshot }).fillableNotional, 301);
});

test('reflection is reproducible, grounded and skipped for a lone observation', () => {
  assert.equal(reviewWindows([results[5]]), null);
  assert.deepEqual(reviewWindows(results), reviewWindows(fixtures().map(simulateWindow)));
  assert.equal(reviewWindows(results)?.proposed_tendency.scope, 'execution_quality');
  assert.ok(pack.samples.every(s => s.expected_output.status === 'needs_human_review'));
});
