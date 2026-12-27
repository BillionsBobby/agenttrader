import { createHash } from 'node:crypto';
import { buildDeterministicReflectionProposal } from '../src/agent-self-iteration-proposal.ts';
import {
  deriveSelfIterationEvidenceStatus, SELF_ITERATION_CONTRACT_VERSION, SELF_ITERATION_EVIDENCE_SOURCE_TABLES,
  type ReflectionEvidencePack, type SelfIterationEvidenceRef,
} from '../src/contracts/agent-self-iteration.ts';
import type { simulateWindow } from '../src/simulation.ts';

const types: Record<string, SelfIterationEvidenceRef['evidence_type']> = {
  briefing_created: 'trajectory', decision_submitted: 'decision', decision_abstained: 'abstention',
  action_accepted: 'action', action_rejected: 'action', window_consumed: 'window_consumption',
  execution_recorded: 'execution', replay_created: 'replay', account_snapshot_recorded: 'portfolio_snapshot',
};

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Proposed feedback is returned for human review. No agent settings are written.
export function reviewWindows(runs: ReturnType<typeof simulateWindow>[]) {
  const refs: ReflectionEvidencePack['evidence_refs'] = [];
  for (const { trace } of runs) {
    for (const event of trace.events) {
      const kind = types[event.event_type];
      if (!kind) continue;
      refs.push({
        evidence_type: kind, source_table: SELF_ITERATION_EVIDENCE_SOURCE_TABLES[kind][0],
        source_id: event.event_id, evidence_hash: digest(event), trajectory_id: trace.trajectory_id,
        recorded_at: event.occurred_at, summary: { event_type: event.event_type },
        decision_id: kind === 'decision' ? trace.trajectory_id : null,
        action_id: typeof event.source_snapshot.action_id === 'string' ? event.source_snapshot.action_id : null,
      });
    }
  }
  const evidenceStatus = deriveSelfIterationEvidenceStatus(refs, { outcomeExpected: false });
  if (evidenceStatus === 'incomplete') return null;
  return buildDeterministicReflectionProposal({
    schema_version: 'self_iteration_storage_v1', contract_version: SELF_ITERATION_CONTRACT_VERSION,
    agent_id: 'paper-agent', reflection_id: 'synthetic-review', reflection_type: 'execution',
    period_start: refs[0].recorded_at, period_end: refs[refs.length - 1].recorded_at,
    evidence_status: evidenceStatus, evidence_refs: refs, pack_hash: digest(refs),
  });
}
