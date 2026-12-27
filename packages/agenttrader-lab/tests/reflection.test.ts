import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseSelfIterationJsonl, validateSelfIterationRecords } from '../src/self-iteration-validation.ts';
test('reflection periods close at 16:00 New York and survive DST', async () => {
  const {
    getCompletedReflectionPeriods,
    getLatestCompletedReflectionPeriod,
    getNextReflectionReadyAt,
  } = await import('../src/agent-reflection-period.ts');

  assert.deepEqual(
    getLatestCompletedReflectionPeriod(new Date('2026-09-15T21:00:00.000Z')),
    {
      start: '2026-09-14T20:00:00.000Z',
      end: '2026-09-15T20:00:00.000Z',
    }
  );
  assert.deepEqual(
    getLatestCompletedReflectionPeriod(new Date('2026-09-15T19:00:00.000Z')),
    {
      start: '2026-09-13T20:00:00.000Z',
      end: '2026-09-14T20:00:00.000Z',
    }
  );
  assert.deepEqual(
    getLatestCompletedReflectionPeriod(new Date('2026-11-01T22:00:00.000Z')),
    {
      start: '2026-10-31T20:00:00.000Z',
      end: '2026-11-01T21:00:00.000Z',
    }
  );
  assert.equal(
    getNextReflectionReadyAt(new Date('2026-09-15T19:00:00.000Z')),
    '2026-09-15T20:30:00.000Z'
  );
  const periods = getCompletedReflectionPeriods(
    new Date('2026-09-15T21:00:00.000Z'),
    3
  );
  assert.equal(periods.length, 3);
  assert.equal(periods[0]?.start, '2026-09-12T20:00:00.000Z');
  assert.equal(periods[2]?.end, '2026-09-15T20:00:00.000Z');
});

test('self-iteration proposals are deterministic and evidence-backed', async () => {
  const { buildDeterministicReflectionProposal } = await import(
    '../src/agent-self-iteration-proposal.ts'
  );
  const evidenceRefs = [
    ['decision', 'decision_submissions', 'decision_submitted'],
    ['action', 'decision_actions', 'action_accepted'],
    ['execution', 'trade_executions', 'execution_recorded'],
    ['portfolio_snapshot', 'account_snapshots', 'account_snapshot_recorded'],
    ['replay', 'trade_replays', 'replay_created'],
    ['trajectory', 'agent_trajectory_events', 'trajectory_linked'],
  ].map(([evidenceType, sourceTable, eventType], index) => ({
    evidence_type: evidenceType,
    source_table: sourceTable,
    source_id: `source_${index}`,
    evidence_hash: `${index + 1}`.repeat(64),
    trajectory_id: 'traj_proposal_test',
    decision_id: 'dec_proposal_test',
    action_id: evidenceType === 'action' ? 'action_proposal_test' : null,
    summary: { event_type: eventType },
    recorded_at: '2026-09-06T12:00:00.000Z',
  }));
  const pack = {
    schema_version: 'self_iteration_storage_v1',
    contract_version: '2026-09-06.1',
    reflection_id: 'reflection_proposal_test',
    agent_id: 'agt_proposal_test',
    reflection_type: 'execution',
    period_start: '2026-09-06T00:00:00.000Z',
    period_end: '2026-09-07T00:00:00.000Z',
    evidence_status: 'execution_complete',
    evidence_refs: evidenceRefs,
    pack_hash: 'f'.repeat(64),
  } as Parameters<typeof buildDeterministicReflectionProposal>[0];

  const first = buildDeterministicReflectionProposal(pack);
  const second = buildDeterministicReflectionProposal(pack);
  assert.deepEqual(first, second);
  assert.equal(first.proposed_tendency.scope, 'execution_quality');
  assert.equal(first.judgment_strength, 'low');
  assert.equal(first.evidence_refs.length, evidenceRefs.length);
  assert.equal(JSON.stringify(first).includes('summary'), false);

  assert.throws(
    () =>
      buildDeterministicReflectionProposal({
        ...pack,
        evidence_status: 'incomplete',
      }),
    /not mature enough/
  );
});

  test('self-iteration JSONL validator accepts a linked local review chain', () => {
    const jsonl = [
      {
        event_id: 'review_1',
        recorded_at: '2026-08-25T00:05:00.000Z',
        event_type: 'daily_reflection',
        review_date: '2026-08-24',
        decision_ids: ['dec_1'],
        facts: 'One decision was executed.',
        diagnosis: 'Entry evidence was weak.',
        reflection: 'I entered too early.',
        proposed_tendency: 'Require stronger entry confirmation.',
        judgment_strength: 'low',
      },
      {
        event_id: 'feedback_1',
        recorded_at: '2026-08-25T00:06:00.000Z',
        event_type: 'user_feedback',
        reflection_event_id: 'review_1',
        action: 'modify',
        final_tendency: 'Require confirmation while keeping position sizes small.',
      },
    ]
      .map((record) => JSON.stringify(record))
      .join('\n');
    const parsed = parseSelfIterationJsonl(jsonl);
    const result = validateSelfIterationRecords(parsed.records, parsed.errors);

    assert.equal(result.valid, true);
    assert.equal(result.summary.records, 2);
    assert.equal(result.summary.current_tendency, 'Require confirmation while keeping position sizes small.');
    assert.equal(result.summary.latest_thinking_version, null);
  });

  test('self-iteration JSONL validator rejects secrets and broken references', () => {
    const parsed = parseSelfIterationJsonl(
      JSON.stringify({
        event_id: 'feedback_1',
        recorded_at: '2026-08-25T00:06:00.000Z',
        event_type: 'user_feedback',
        reflection_event_id: 'missing_review',
        action: 'accept',
        api_key: 'fixture',
      })
    );
    const result = validateSelfIterationRecords(parsed.records, parsed.errors);

    assert.equal(result.valid, false);
    assert.match(result.errors.join('\n'), /earlier reflection/);
    assert.match(result.errors.join('\n'), /secret-like data/);
  });

  test('self-iteration JSONL validator rejects embedded runtime tokens and incomplete reviews', () => {
    const parsed = parseSelfIterationJsonl(
      JSON.stringify({
        event_id: 'review_unsafe',
        recorded_at: '2026-08-25T00:05:00Z',
        event_type: 'daily_reflection',
        review_date: '2026-08-24',
        decision_ids: ['dec_1', 'dec_1'],
        proposed_tendency: 'Wait for confirmation.',
        judgment_strength: 'low',
        notes: 'runtime credential at_1234567890abcdefghijklmnopqrstuv',
      })
    );
    const result = validateSelfIterationRecords(parsed.records, parsed.errors);

    assert.equal(result.valid, false);
    assert.match(result.errors.join('\n'), /secret-like data/);
    assert.match(result.errors.join('\n'), /decision_ids must contain unique/);
    assert.match(result.errors.join('\n'), /facts is required/);
    assert.match(result.errors.join('\n'), /diagnosis is required/);
    assert.match(result.errors.join('\n'), /reflection is required/);
  });
