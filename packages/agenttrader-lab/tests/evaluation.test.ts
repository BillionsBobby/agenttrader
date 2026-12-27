import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildTrajectoryLangfuseComparison } from '../src/trajectory-langfuse-comparison.ts';
  test('Langfuse comparison reports trajectory strengths and missing generation telemetry', () => {
    const report = buildTrajectoryLangfuseComparison([
      {
        schema_version: 'agent_trajectory_jsonl_export_v1',
        trajectory_id: 'traj_1',
        agent_id_hash: 'hashed-agent',
        briefing_window_id: '2026-08-25T21:10',
        events: [
          {
            event_type: 'decision_submitted',
            decision_id: 'dec_1',
            occurred_at: '2026-08-25T21:10:10.000Z',
            payload: { reason_tag: 'momentum' },
          },
          {
            event_type: 'execution_recorded',
            decision_id: 'dec_1',
            action_id: 'action_1',
            occurred_at: '2026-08-25T21:10:11.000Z',
            source_snapshot: { filled_units: '1' },
          },
        ],
        labels: [
          {
            label_type: 'execution_quality',
            label_value: 'filled',
            label_score: 1,
          },
        ],
      },
    ]);

    assert.equal(report.trajectory_count, 1);
    assert.equal(report.coverage.trace_identity.covered, 1);
    assert.equal(report.coverage.observation_tree.covered, 1);
    assert.equal(report.coverage.scores.covered, 1);
    assert.equal(report.coverage.model_usage_cost.missing, 1);
    assert.equal(report.safe_next_step.production_import_graph_changed, false);
  });

  test('Langfuse comparison does not treat generic trading fields as model telemetry', () => {
    const report = buildTrajectoryLangfuseComparison([
      {
        trajectory_id: 'traj_generic_fields',
        events: [
          {
            event_type: 'execution_recorded',
            occurred_at: '2026-08-25T21:10:11.000Z',
            payload: {
              model: 'top_of_book_ioc',
              cost: 12,
              duration_ms: 45,
              version: 'trade_execution_v1',
            },
          },
        ],
        labels: [],
      },
    ]);

    assert.equal(report.coverage.model_usage_cost.missing, 1);
    assert.equal(report.coverage.latency.missing, 1);
    assert.equal(report.coverage.release_environment.missing, 1);
  });
{
  const {
    assertEvaluationPackIsSafe,
    buildTrajectoryEvaluationPack,
  } = await import('../src/trajectory-evaluation-pack.ts');

  test('Evaluation Pack V0 normalizes trace roles without inventing a golden answer', () => {
    const report = buildTrajectoryEvaluationPack(
      [
        {
          schema_version: 'agent_trajectory_jsonl_export_v1',
          trajectory_id: 'traj_eval_1',
          agent_id_hash: 'hashed-agent',
          briefing_window_id: '2026-08-29T03:00',
          started_at: '2026-08-29T03:00:00.000Z',
          updated_at: '2026-08-29T03:00:02.000Z',
          events: [
            {
              event_index: 0,
              event_id: 'event_briefing',
              event_type: 'briefing_created',
              occurred_at: '2026-08-29T03:00:00.000Z',
              source_snapshot: { market_status: 'open' },
            },
            {
              event_index: 1,
              event_id: 'event_decision',
              event_type: 'decision_submitted',
              decision_id: 'dec_1',
              occurred_at: '2026-08-29T03:00:01.000Z',
              source_snapshot: { side: 'buy', symbol: 'BTC' },
            },
            {
              event_index: 2,
              event_id: 'event_execution',
              event_type: 'execution_recorded',
              decision_id: 'dec_1',
              action_id: 'action_1',
              occurred_at: '2026-08-29T03:00:02.000Z',
              source_snapshot: { status: 'partial', filled_units: '0.5' },
            },
          ],
          labels: [
            {
              label_id: 'label_1',
              label_type: 'execution_quality',
              label_value: 'partial_fill',
              label_score: 0.5,
            },
          ],
        },
      ],
      { generatedAt: '2026-08-29T04:00:00.000Z' }
    );

    assert.equal(report.manifest.sample_count, 1);
    assert.equal(report.manifest.sample_inventory[0].sample_class, 'partially_filled');
    assert.equal(report.manifest.safety.production_import_graph_changed, false);
    assert.equal(report.samples[0].sample_class, 'partially_filled');
    assert.deepEqual(report.samples[0].flow.observations[0].input, {
      market_status: 'open',
    });
    assert.deepEqual(report.samples[0].flow.observations[1].output, {
      side: 'buy',
      symbol: 'BTC',
    });
    assert.equal(report.samples[0].expected_output.status, 'needs_human_review');
    assert.equal(report.samples[0].expected_output.value, null);
    assert.equal(report.samples[0].scores.numeric_score_count, 1);
    assert.equal(report.samples[0].annotation_template.status, 'needs_human_review');
    assert.equal(
      report.samples[0].annotation_template.rubric_scores.protocol_compliance.score,
      null
    );
    assert.equal(
      report.showcase_selection.selections.find(
        (selection) => selection.sample_class === 'partially_filled'
      )?.sample_id,
      'traj_eval_1'
    );
    assert.equal(report.quality_summary.release_readiness.ready_for_sharing, false);
  });

test('Evaluation Pack V0 classifies mixed trajectories by focused action', () => {
  const mixedEvents = [
    {
      event_index: 0,
      event_id: 'event_briefing',
      event_type: 'briefing_created',
      occurred_at: '2026-07-07T15:45:00.000Z',
    },
    {
      event_index: 1,
      event_id: 'event_decision',
      event_type: 'decision_submitted',
      decision_id: 'dec_mixed',
      occurred_at: '2026-07-07T15:47:16.000Z',
    },
    {
      event_index: 2,
      event_id: 'event_accepted_qqq',
      event_type: 'action_accepted',
      action_id: 'action_db_qqq',
      occurred_at: '2026-07-07T15:47:16.100Z',
    },
    {
      event_index: 3,
      event_id: 'event_replay_qqq',
      event_type: 'replay_created',
      action_id: 'action_db_qqq',
      source_id: 'replay_qqq',
      occurred_at: '2026-07-07T15:47:16.200Z',
      source_snapshot: {
        action_id: 'act_qqq',
        execution_status: 'filled',
      },
    },
    {
      event_index: 4,
      event_id: 'event_accepted_btc',
      event_type: 'action_accepted',
      action_id: 'action_db_btc',
      occurred_at: '2026-07-07T15:47:16.300Z',
    },
    {
      event_index: 5,
      event_id: 'event_replay_btc',
      event_type: 'replay_created',
      action_id: 'action_db_btc',
      source_id: 'replay_btc',
      occurred_at: '2026-07-07T15:47:16.400Z',
      source_snapshot: {
        action_id: 'act_btc',
        execution_status: 'blocked',
        unfilled_reason: 'insufficient_funds',
      },
    },
  ];
  const baseRecord = {
    schema_version: 'agent_trajectory_jsonl_export_v1',
    trajectory_id: 'traj_mixed',
    agent_id_hash: 'hashed-agent',
    briefing_window_id: '2026-07-07T15:45',
    events: mixedEvents,
    labels: [],
  };
  const report = buildTrajectoryEvaluationPack([
    {
      ...baseRecord,
      evaluation_focus: {
        candidate_id: 'traj_mixed__act_qqq',
        scope: 'action',
        sample_class: 'filled',
        action_id: 'act_qqq',
        replay_id: 'replay_qqq',
        review_status: 'accepted',
        action_status: 'filled',
        execution_status: 'filled',
      },
    },
    {
      ...baseRecord,
      evaluation_focus: {
        candidate_id: 'traj_mixed__act_btc',
        scope: 'action',
        sample_class: 'execution_not_filled',
        action_id: 'act_btc',
        replay_id: 'replay_btc',
        review_status: 'accepted',
        action_status: 'rejected',
        execution_status: 'blocked',
      },
    },
  ]);

  assert.deepEqual(
    report.samples.map((sample) => [sample.sample_id, sample.sample_class]),
    [
      ['traj_mixed__act_qqq', 'filled'],
      ['traj_mixed__act_btc', 'execution_not_filled'],
    ]
  );
  assert.deepEqual(report.samples[1].actual_output.replay, {
    action_id: 'act_btc',
    execution_status: 'blocked',
    unfilled_reason: 'insufficient_funds',
  });
  assert.equal(report.samples[1].actual_output.execution, null);
  assert.equal(
    report.quality_summary.showcase_coverage.missing_classes.includes(
      'execution_not_filled'
    ),
    false
  );
});

test('Evaluation Pack V0 never treats context-only traces as no_trade', () => {
    const report = buildTrajectoryEvaluationPack([
      {
        trajectory_id: 'traj_context_only',
        events: [
          {
            event_type: 'briefing_created',
            occurred_at: '2026-08-29T03:00:00.000Z',
          },
        ],
        labels: [],
      },
      {
        trajectory_id: 'traj_explicit_no_trade',
        events: [
          {
            event_type: 'decision_abstained',
            occurred_at: '2026-08-29T03:05:00.000Z',
          },
        ],
        labels: [],
      },
    ]);

    assert.equal(report.samples[0].sample_class, 'context_only_unverified');
    assert.equal(report.samples[1].sample_class, 'no_trade');
    assert.equal(report.quality_summary.data_semantics.context_only_is_not_no_trade, true);
    assert.equal(report.quality_summary.data_semantics.explicit_no_trade_observed, true);
});

  test('Evaluation Pack V0 fails closed on secret-like input', () => {
    assert.throws(
      () =>
        buildTrajectoryEvaluationPack([
          {
            trajectory_id: 'traj_unsafe',
            events: [
              {
                event_type: 'decision_submitted',
                occurred_at: '2026-08-29T03:00:01.000Z',
                payload: { authorization: 'redacted' },
              },
            ],
            labels: [],
          },
        ]),
      /secret-like field/
    );
    assert.doesNotThrow(() =>
      assertEvaluationPackIsSafe({ safety: { sensitive_data_checked: true } })
    );
  });
}
