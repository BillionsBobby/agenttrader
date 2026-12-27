import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseOperationResultQuery, reconcileAgentOperation,
  type ObservedDecision, type OperationObservationRepository, type DecisionAttemptObservation,
} from '../src/agent-operation-reconciliation.ts';

function repository(record?: ObservedDecision): OperationObservationRepository {
  return {
    readDecisions: async () => record ? [record] : [],
    readAbstentions: async () => [], readDetails: async () => [],
  };
}
function decision(status = 'pending'): ObservedDecision {
  return {
    submissionId: 'submission-1', decisionId: 'decision-1', windowId: 'window-1',
    status: 'accepted', rejectionReason: null, receivedAt: '2026-10-12T01:00:00.000Z',
    recordedResponse: null,
    actions: [{ actionId: 'action-1', status, executionId: status === 'filled' ? 'execution-1' : null,
      symbol: 'AAPL', market: 'stock', side: 'buy', filledUnits: status === 'filled' ? 1 : null,
      fillPrice: status === 'filled' ? 100 : null, fee: status === 'filled' ? 0.05 : null,
      rejectionReason: status === 'rejected' ? 'market_unavailable' : null }],
  };
}
const query = { operation: 'decision' as const, operationId: 'decision-1' };

function rejectedAttempts(): DecisionAttemptObservation {
  return { count: 1, inProgress: 0, unknown: 0, rejected: 1, windowIds: ['window-1'],
    latestRejected: { decisionId: 'decision-1', windowId: 'window-1', payloadHash: 'a'.repeat(64),
      startedAt: '2026-11-07T01:00:00Z', finishedAt: '2026-11-07T01:00:01Z',
      response: { success: false, error: { code: 'BAD_REQUEST', message: 'reason_tag must be 2-4 words',
        retry_allowed: true, retry_scope: 'same_window', terminal_for_window: false } } } };
}

test('durably rejected pre-execution attempts expose the exact failure and payload hash', async () => {
  const scoped = repository();
  scoped.readDecisionObservation = async () => ({ records: [], attempts: rejectedAttempts() });
  const result = await reconcileAgentOperation('agent-a', query, scoped);
  assert.equal(result.observation, 'observed');
  assert.equal(result.execution_state, 'terminal');
  assert.equal(result.receipt_available, true);
  assert.equal(result.retry_guidance.automatic_resubmission_allowed, false);
  const observed = result.observed as Record<string, unknown>;
  assert.equal(observed.execution_attempted, false);
  assert.equal(observed.window_consumed_by_request, false);
  assert.equal(observed.request_payload_sha256, 'a'.repeat(64));
  assert.deepEqual(result.recorded_response, rejectedAttempts().latestRejected!.response);
});

test('unfinished or uncertain retries suppress a prior rejection and any historical fill', async () => {
  for (const pending of ['inProgress', 'unknown'] as const) {
    for (const records of [[], [decision('filled')]]) {
      const attempts = { ...rejectedAttempts(), count: 2, [pending]: 1 };
      const scoped = repository();
      scoped.readDecisionObservation = async () => ({ records, attempts });
      const result = await reconcileAgentOperation('agent-a', query, scoped);
      assert.equal(result.execution_state, pending === 'inProgress' ? 'in_progress' : 'unknown');
      assert.equal(result.receipt_available, false);
      assert.equal(result.recorded_response, null);
    }
  }
});

test('a corrected same-ID completed attempt reconciles its domain result', async () => {
  const scoped = repository();
  scoped.readDecisionObservation = async () => ({ records: [decision('filled')],
    attempts: { ...rejectedAttempts(), count: 2 } });
  const result = await reconcileAgentOperation('agent-a', query, scoped);
  assert.equal(result.execution_state, 'terminal');
  assert.equal((result.observed as { actions: Array<{ status: string }> }).actions[0].status, 'filled');
});

test('different windows, malformed rejection evidence, and completed attempts without domain rows stay unknown', async () => {
  const samples = [
    { ...rejectedAttempts(), windowIds: ['window-1', 'window-2'] },
    { ...rejectedAttempts(), latestRejected: { ...rejectedAttempts().latestRejected!, response: null } },
    { ...rejectedAttempts(), count: 2 },
  ];
  for (const attempts of samples) {
    const scoped = repository();
    scoped.readDecisionObservation = async () => ({ records: [], attempts });
    const result = await reconcileAgentOperation('agent-a', query, scoped);
    assert.equal(result.observation, 'observed');
    assert.equal(result.execution_state, 'unknown');
    assert.equal(result.recorded_response, null);
  }
});

test('reconciliation validates operation/ID and refuses caller-selected identities', () => {
  assert.equal(parseOperationResultQuery({ operation: 'decision', operation_id: ' id ' }).ok, true);
  for (const invalid of [null, {}, { operation: 'rotate_key', operation_id: 'one' },
    { operation: 'decision', operation_id: '' }, { operation: 'decision', operation_id: 'x'.repeat(201) },
    { operation: 'decision', operation_id: 'one', agent_id: 'other' }]) {
    assert.equal(parseOperationResultQuery(invalid).ok, false);
  }
});

test('an absent observation never promises rollback or automatic resubmission', async () => {
  const result = await reconcileAgentOperation('agent-a', query, repository());
  assert.equal(result.observation, 'not_observed');
  assert.equal(result.execution_state, 'unknown');
  assert.equal(result.receipt_available, false);
  assert.equal(result.retry_guidance.automatic_resubmission_allowed, false);
  assert.match(result.warning!, /still be running/);
});

test('accepted submission with pending action remains in progress', async () => {
  const result = await reconcileAgentOperation('agent-a', query, repository(decision()));
  assert.equal(result.execution_state, 'in_progress');
  assert.equal(result.receipt_available, false);
  assert.equal(result.recorded_response, null);
  assert.equal('post_trade_account' in result, false);
});

test('filled/partial/rejected are observed without manufacturing missing receipts', async () => {
  for (const status of ['filled', 'partial', 'rejected']) {
    const record = decision(status);
    if (status === 'partial') {
      record.actions[0].executionId = 'execution-partial'; record.actions[0].filledUnits = 0.5;
    }
    const result = await reconcileAgentOperation('agent-a', query, repository(record));
    assert.equal(result.execution_state, 'terminal');
    assert.equal(result.recorded_response, null);
    assert.equal(result.receipt_available, false);
    assert.match(result.warning!, /not.*execution receipt/);
  }
});

test('a filled status without an execution row is unknown, not completed', async () => {
  const record = decision('filled'); record.actions[0].executionId = null;
  assert.equal((await reconcileAgentOperation('agent-a', query, repository(record))).execution_state, 'unknown');
});

test('only an ID-matching recorded response is exposed, with sensitive evidence redacted', async () => {
  const record = decision('filled');
  record.recordedResponse = { success: true, data: {
    decision_id: 'decision-1', window_id: 'window-1', final_outcome: 'filled', api_key: 'fixture',
    note: 'Bearer test-secret',
  } };
  const result = await reconcileAgentOperation('agent-a', query, repository(record));
  assert.equal(result.receipt_available, true);
  assert.deepEqual(result.recorded_response, { success: true, data: {
    decision_id: 'decision-1', window_id: 'window-1', final_outcome: 'filled', api_key: '[REDACTED]', note: 'Bearer [REDACTED]',
  } });
  record.recordedResponse = { success: true, data: { decision_id: 'another' } };
  assert.equal((await reconcileAgentOperation('agent-a', query, repository(record))).receipt_available, false);
});

test('every repository lookup receives the authenticated agent ID and original operation ID', async () => {
  const calls: unknown[] = [];
  const scoped: OperationObservationRepository = {
    readDecisions: async (...args) => { calls.push(['decision', ...args]); return []; },
    readAbstentions: async (...args) => { calls.push(['abstention', ...args]); return []; },
    readDetails: async (...args) => { calls.push(['detail', ...args]); return []; },
  };
  for (const operation of ['decision', 'abstention', 'detail'] as const) {
    await reconcileAgentOperation('agent-a', { operation, operationId: 'original-id' }, scoped);
  }
  assert.deepEqual(calls, [
    ['decision', 'agent-a', 'original-id', undefined], ['abstention', 'agent-a', 'original-id', undefined], ['detail', 'agent-a', 'original-id', undefined],
  ]);
});

test('duplicate client IDs are ambiguous and never select an arbitrary latest record', async () => {
  const scoped = repository(); scoped.readDecisions = async () => [decision('filled'), decision('rejected')];
  const result = await reconcileAgentOperation('agent-a', query, scoped);
  assert.equal(result.execution_state, 'unknown');
  assert.equal(result.recorded_response, null);
  assert.equal(result.retry_guidance.automatic_resubmission_allowed, false);
  assert.match(result.warning!, /ambiguous/);
});

test('abstention and detail expose domain observations without claiming missing original responses', async () => {
  const scoped = repository();
  scoped.readAbstentions = async () => [{ abstentionId: 'abstention-1', windowId: 'window-1',
    reasonCode: 'insufficient_data', createdAt: null, recordedResponse: null }];
  scoped.readDetails = async () => [{ detailId: 'detail-row', requestId: 'detail-1', windowId: 'window-1',
    requestedAt: null, recordedResponse: null }];
  const abstention = await reconcileAgentOperation('agent-a', { operation: 'abstention', operationId: 'abstention-1' }, scoped);
  const detail = await reconcileAgentOperation('agent-a', { operation: 'detail', operationId: 'detail-1' }, scoped);
  assert.equal(abstention.execution_state, 'terminal');
  assert.equal(detail.execution_state, 'not_applicable');
  assert.equal(detail.receipt_available, false);
  assert.match(detail.warning!, /another window request/);
});


test('contradictory rejection/execution and duplicate action IDs remain unknown', async () => {
  const rejected = decision('rejected'); rejected.actions[0].executionId = 'conflicting-execution';
  assert.equal((await reconcileAgentOperation('agent-a', query, repository(rejected))).execution_state, 'unknown');
  const duplicate = decision('filled'); duplicate.actions.push({ ...duplicate.actions[0] });
  assert.equal((await reconcileAgentOperation('agent-a', query, repository(duplicate))).execution_state, 'unknown');
});


test('original window is validated and passed to all agent-scoped repository queries', async () => {
  assert.deepEqual(parseOperationResultQuery({ operation: 'decision', operation_id: 'same-id', window_id: ' window-old ' }), {
    ok: true, value: { operation: 'decision', operationId: 'same-id', windowId: 'window-old' },
  });
  assert.equal(parseOperationResultQuery({ operation: 'decision', operation_id: 'same-id', window_id: '' }).ok, false);
  const calls: unknown[] = [];
  const scoped: OperationObservationRepository = {
    readDecisions: async (...args) => { calls.push(args); return []; },
    readAbstentions: async (...args) => { calls.push(args); return []; },
    readDetails: async (...args) => { calls.push(args); return []; },
  };
  for (const operation of ['decision', 'abstention', 'detail'] as const) {
    await reconcileAgentOperation('agent-a', { operation, operationId: 'same-id', windowId: 'window-old' }, scoped);
  }
  assert.deepEqual(calls, Array.from({ length: 3 }, () => ['agent-a', 'same-id', 'window-old']));
});

test('an ID-matching receipt from another window is never presented as this operation result', async () => {
  const record = decision('filled');
  record.recordedResponse = { success: true, data: { decision_id: 'decision-1', window_id: 'other-window' } };
  const result = await reconcileAgentOperation('agent-a', query, repository(record));
  assert.equal(result.receipt_available, false);
  assert.equal(result.recorded_response, null);
});


test('coarse submission status is not presented as a reconstructed detailed review status', async () => {
  const record = decision('filled');
  record.actions.push({ ...record.actions[0], actionId: 'risk-rejected-action', status: 'rejected',
    executionId: null, filledUnits: null, fillPrice: null, fee: null,
    rejectionReason: 'POSITION_CONCENTRATION_LIMIT' });
  record.recordedResponse = { success: true, data: { decision_id: 'decision-1', window_id: 'window-1',
    review_status: 'partially_accepted', final_outcome: 'partially_filled' } };
  const result = await reconcileAgentOperation('agent-a', query, repository(record));
  const observed = result.observed as Record<string, unknown>;
  assert.equal(observed.submission_status, 'accepted');
  assert.equal('review_status' in observed, false);
  assert.deepEqual(result.recorded_response, record.recordedResponse);
});


test('REST observations mask legacy claim links and Cookie headers while preserving public URLs', async () => {
  const record = decision('filled');
  const publicUrl = 'https://platform.example/v2/agents/public-agent';
  const docsUrl = 'https://docs.example/guides/runtime';
  record.recordedResponse = { success: true, data: {
    decision_id: 'decision-1', window_id: 'window-1',
    claim_url: 'https://platform.example/claim/TEST1234',
    nested: { claimUrl: 'https://platform.example/claim/TEST5678' },
    diagnostic: `HTTP headers\nCookie: fixture_session=fake-session-value; tracking=fake-value\nSet-Cookie: fixture_session=fake-response-value; HttpOnly\nDocumentation: ${docsUrl}`,
    rationale: `Original claim https://platform.example/claim/TEST1234 and public evidence ${publicUrl}`,
    alternate_claim: 'https://platform.example/v2/claim?claim_token=TEST5678',
    claim_lookup: 'https://platform.example/api/public/claim/TEST9999',
    public_url: publicUrl, docs_url: docsUrl,
  } };
  const result = await reconcileAgentOperation('agent-a', query, repository(record));
  const response = result.recorded_response as { data: Record<string, unknown> };
  assert.equal(response.data.claim_url, '[REDACTED]');
  assert.deepEqual(response.data.nested, { claimUrl: '[REDACTED]' });
  assert.equal(response.data.alternate_claim, '[REDACTED_CLAIM_URL]');
  assert.equal(response.data.claim_lookup, '[REDACTED_CLAIM_URL]');
  assert.equal(response.data.public_url, publicUrl);
  assert.equal(response.data.docs_url, docsUrl);
  assert.match(String(response.data.diagnostic), /Cookie: \[REDACTED\]/);
  assert.match(String(response.data.diagnostic), /Set-Cookie: \[REDACTED\]/);
  assert.ok(String(response.data.diagnostic).includes(docsUrl));
  assert.ok(String(response.data.rationale).includes(publicUrl));
  const serialized = JSON.stringify(response);
  for (const sensitive of ['TEST1234', 'TEST5678', 'TEST9999', 'fake-session-value', 'fake-response-value', 'fake-value']) {
    assert.equal(serialized.includes(sensitive), false);
  }
});
