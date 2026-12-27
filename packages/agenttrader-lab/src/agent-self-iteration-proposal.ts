import {
  SELF_ITERATION_CONTRACT_VERSION,
  evidenceSupportsReflection,
  type ReflectionProposalV1,
  type ReflectionEvidencePack,
  type SelfIterationEvidenceRef,
  type TendencyScope,
} from './contracts/agent-self-iteration.ts';

type EvidenceRef = ReflectionEvidencePack['evidence_refs'][number];

type EvidenceCounts = {
  decisions: number;
  abstentions: number;
  acceptedActions: number;
  rejectedActions: number;
  executions: number;
  portfolioSnapshots: number;
  replays: number;
  outcomeLabels: number;
  positiveOutcomes: number;
  negativeOutcomes: number;
  uniqueDecisions: number;
  uniqueActions: number;
};

type TendencyChoice = {
  scope: TendencyScope;
  diagnosis: string;
  lesson: string;
  instruction: string;
};

function eventType(ref: EvidenceRef) {
  return typeof ref.summary.event_type === 'string'
    ? ref.summary.event_type
    : null;
}

function outcomeValue(ref: EvidenceRef) {
  return typeof ref.summary.label_value === 'string'
    ? ref.summary.label_value.toLowerCase()
    : '';
}

function uniqueCount(values: Array<string | null | undefined>) {
  return new Set(values.filter((value): value is string => Boolean(value))).size;
}

function countEvidence(pack: ReflectionEvidencePack): EvidenceCounts {
  const countEvent = (value: string) =>
    pack.evidence_refs.filter((ref) => eventType(ref) === value).length;
  const outcomeRefs = pack.evidence_refs.filter(
    (ref) => ref.evidence_type === 'outcome_label'
  );
  return {
    decisions: countEvent('decision_submitted'),
    abstentions: countEvent('decision_abstained'),
    acceptedActions: countEvent('action_accepted'),
    rejectedActions: countEvent('action_rejected'),
    executions: countEvent('execution_recorded'),
    portfolioSnapshots: pack.evidence_refs.filter(
      (ref) => ref.evidence_type === 'portfolio_snapshot'
    ).length,
    replays: pack.evidence_refs.filter((ref) => ref.evidence_type === 'replay')
      .length,
    outcomeLabels: outcomeRefs.length,
    positiveOutcomes: outcomeRefs.filter((ref) =>
      outcomeValue(ref).includes('positive')
    ).length,
    negativeOutcomes: outcomeRefs.filter((ref) =>
      outcomeValue(ref).includes('negative')
    ).length,
    uniqueDecisions: uniqueCount(pack.evidence_refs.map((ref) => ref.decision_id)),
    uniqueActions: uniqueCount(pack.evidence_refs.map((ref) => ref.action_id)),
  };
}

function formatPeriodLabel(pack: ReflectionEvidencePack) {
  return `${pack.period_start.slice(0, 10)} -> ${pack.period_end.slice(0, 10)}`;
}

function evidenceMix(pack: ReflectionEvidencePack) {
  const counts = new Map<string, number>();
  for (const ref of pack.evidence_refs) {
    counts.set(ref.evidence_type, (counts.get(ref.evidence_type) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 3)
    .map(([type, count]) => `${type}:${count}`)
    .join(', ');
}

function chooseTendency(
  pack: ReflectionEvidencePack,
  counts: EvidenceCounts
): TendencyChoice {
  const period = formatPeriodLabel(pack);
  const totalTerminalChoices = counts.decisions + counts.abstentions;
  const abstentionShare = totalTerminalChoices > 0
    ? Math.round((counts.abstentions / totalTerminalChoices) * 100)
    : 0;

  if (counts.abstentions > 0 && counts.decisions === 0) {
    return {
      scope: 'signal_confirmation',
      diagnosis:
        `${period}: this cycle contains ${counts.abstentions} evidence-backed abstentions and no submitted trade decision, so the useful signal is selectivity rather than execution quality.`,
      lesson:
        'Capital preservation is valid here, but the next iteration should record the strongest missing confirmation so the operator can tell disciplined waiting from an overly passive runtime.',
      instruction:
        'Keep abstaining when confirmation is missing, but name the decisive missing signal before closing the window.',
    };
  }

  if (counts.rejectedActions > counts.acceptedActions) {
    return {
      scope: 'signal_confirmation',
      diagnosis:
        `${period}: ${counts.rejectedActions} rejected actions exceeded ${counts.acceptedActions} accepted actions, pointing to an eligibility or constraint-checking problem before submission.`,
      lesson:
        'The runtime should not treat a candidate as trade-ready until current-window platform restrictions, market state, and account limits agree with the thesis.',
      instruction:
        'Before submitting, require current-window evidence that the action remains tradable, compliant, and sized inside the latest object risk limits.',
    };
  }

  if (counts.acceptedActions > counts.executions) {
    return {
      scope: 'execution_quality',
      diagnosis:
        `${period}: ${counts.acceptedActions} actions passed review but only ${counts.executions} executions were recorded, so acceptance and final portfolio change diverged.`,
      lesson:
        'Review acceptance is not execution proof; the next cycle must reconcile final outcome, fill status, and post-trade portfolio state before learning from the action.',
      instruction:
        'After acceptance, verify final execution outcome and portfolio change before treating an action as completed.',
    };
  }

  if (counts.negativeOutcomes > counts.positiveOutcomes) {
    return {
      scope: 'exit_discipline',
      diagnosis:
        `${period}: negative delayed outcomes (${counts.negativeOutcomes}) outnumbered positive outcomes (${counts.positiveOutcomes}), so the completed evidence points to follow-through risk rather than a clean process win.`,
      lesson:
        'Execution completion alone does not establish that the entry and exit process improved results.',
      instruction:
        'Use the next comparable setup to test a tighter invalidation or exit condition without increasing risk.',
    };
  }

  if (counts.executions === 1 && counts.abstentions >= 5) {
    return {
      scope: 'signal_confirmation',
      diagnosis:
        `${period}: the runtime was highly selective (${counts.abstentions} abstentions, ${counts.decisions} submitted decision, ${counts.executions} execution), so the main review question is whether the single trade had evidence that was materially stronger than the skipped windows.`,
      lesson:
        'One clean fill after many no-trade windows is not yet a strategy improvement; it is a candidate for closer comparison against the abstained setups.',
      instruction:
        'For the next trade, record the specific confirmation that separates it from recent abstentions before adding exposure.',
    };
  }

  if (counts.executions > 0 && counts.outcomeLabels === 0) {
    return {
      scope: 'execution_quality',
      diagnosis:
        `${period}: ${counts.executions} executions and ${counts.portfolioSnapshots} portfolio snapshots are linked, but no delayed outcome labels are mature yet.`,
      lesson:
        'The cycle can judge fill and sizing discipline, but it should not claim performance improvement until outcome evidence matures.',
      instruction:
        'Keep sizing bounded and compare each submitted intent with final execution and the next portfolio snapshot before changing strategy.',
    };
  }

  return {
    scope: 'execution_quality',
    diagnosis:
      `${period}: retained evidence is balanced (${counts.decisions} decisions, ${counts.executions} executions, ${counts.outcomeLabels} outcomes; mix ${evidenceMix(pack) || 'none'}), with no dominant rejection, no-fill, or negative-outcome pattern.`,
    lesson:
      'This is a low-strength maintenance review, not proof that the current strategy is better.',
    instruction:
      'Maintain the process while collecting independent outcomes, and only strengthen the strategy after a repeated pattern appears across separate windows.',
  };
}

function proposalEvidenceRefs(
  pack: ReflectionEvidencePack
): SelfIterationEvidenceRef[] {
  return pack.evidence_refs.map((ref) => ({
    evidence_type: ref.evidence_type,
    source_table: ref.source_table,
    source_id: ref.source_id,
    evidence_hash: ref.evidence_hash,
    trajectory_id: ref.trajectory_id,
    decision_id: ref.decision_id,
    action_id: ref.action_id,
  }));
}

export function buildDeterministicReflectionProposal(
  pack: ReflectionEvidencePack
): ReflectionProposalV1 {
  if (!evidenceSupportsReflection(pack.reflection_type, pack.evidence_status)) {
    throw new Error('Evidence Pack is not mature enough for a reflection proposal');
  }
  const counts = countEvidence(pack);
  const tendency = chooseTendency(pack, counts);
  const judgmentStrength =
    counts.executions >= 10 && counts.outcomeLabels >= 8
      ? 'high'
      : counts.executions >= 2 && counts.outcomeLabels >= 1
        ? 'medium'
        : 'low';
  const terminalChoices = counts.decisions + counts.abstentions;
  const abstentionShare = terminalChoices > 0
    ? Math.round((counts.abstentions / terminalChoices) * 100)
    : 0;

  return {
    contract_version: SELF_ITERATION_CONTRACT_VERSION,
    reflection_id: pack.reflection_id,
    agent_id: pack.agent_id,
    reflection_type: pack.reflection_type,
    period_start: pack.period_start,
    period_end: pack.period_end,
    evidence_status: pack.evidence_status,
    facts: [
      `${counts.decisions} decision submissions and ${counts.abstentions} abstentions are referenced (${abstentionShare}% abstention share).`,
      `${counts.acceptedActions} actions were accepted, ${counts.rejectedActions} were rejected, and ${counts.executions} executions were recorded across ${counts.uniqueDecisions} decision ids.`,
      `${counts.portfolioSnapshots} portfolio snapshots and ${counts.replays} replay records are linked; top evidence mix: ${evidenceMix(pack) || 'none'}.`,
      `${counts.outcomeLabels} delayed outcome labels are linked (${counts.positiveOutcomes} positive, ${counts.negativeOutcomes} negative).`,
    ],
    diagnosis: tendency.diagnosis,
    lesson: tendency.lesson,
    proposed_tendency: {
      scope: tendency.scope,
      instruction: tendency.instruction,
    },
    judgment_strength: judgmentStrength,
    evidence_refs: proposalEvidenceRefs(pack),
  };
}
