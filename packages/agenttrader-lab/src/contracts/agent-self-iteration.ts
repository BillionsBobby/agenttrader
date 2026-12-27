export const SELF_ITERATION_CONTRACT_VERSION = '2026-09-06.1';

export const SELF_ITERATION_CAPABILITY = 'self_iteration_v1' as const;

export const REFLECTION_STATUSES = [
  'reflection_due',
  'evidence_pending',
  'evidence_ready',
  'proposal_pending',
  'awaiting_feedback',
  'accepted',
  'modified',
  'rejected',
  'expired',
  'tendency_activated',
  'thinking_synthesized',
] as const;

export type ReflectionStatus = (typeof REFLECTION_STATUSES)[number];

export const REFLECTION_STATUS_TRANSITIONS = {
  reflection_due: ['evidence_pending', 'evidence_ready'],
  evidence_pending: ['evidence_ready'],
  evidence_ready: ['proposal_pending'],
  proposal_pending: ['awaiting_feedback'],
  awaiting_feedback: ['accepted', 'modified', 'rejected', 'expired'],
  accepted: ['tendency_activated'],
  modified: ['tendency_activated'],
  rejected: [],
  expired: [],
  tendency_activated: ['thinking_synthesized'],
  thinking_synthesized: [],
} as const satisfies Record<ReflectionStatus, readonly ReflectionStatus[]>;

export const REFLECTION_TYPES = ['execution', 'outcome'] as const;
export type ReflectionType = (typeof REFLECTION_TYPES)[number];

export const EVIDENCE_STATUSES = [
  'incomplete',
  'execution_complete',
  'outcome_pending',
  'outcome_complete',
] as const;
export type EvidenceStatus = (typeof EVIDENCE_STATUSES)[number];

export const REFLECTION_FEEDBACK_ACTIONS = [
  'accept',
  'modify',
  'reject',
  'expired',
] as const;
export type ReflectionFeedbackAction =
  (typeof REFLECTION_FEEDBACK_ACTIONS)[number];

export const OPERATOR_REFLECTION_FEEDBACK_ACTIONS = [
  'accept',
  'modify',
  'reject',
] as const;
export type OperatorReflectionFeedbackAction =
  (typeof OPERATOR_REFLECTION_FEEDBACK_ACTIONS)[number];

export const TENDENCY_SCOPES = [
  'entry_timing',
  'position_sizing',
  'signal_confirmation',
  'execution_quality',
  'duplicate_avoidance',
  'exit_discipline',
] as const;
export type TendencyScope = (typeof TENDENCY_SCOPES)[number];

export const PROTECTED_TRADING_CONSTRAINTS = [
  'claim_state',
  'runtime_state',
  'market_availability',
  'quote_freshness',
  'decision_window',
  'detail_request_limit',
  'leverage',
  'short_selling',
  'cash_floor',
  'position_concentration',
  'platform_review',
] as const;

export type SelfIterationEvidenceRef = {
  evidence_type:
    | 'decision'
    | 'abstention'
    | 'action'
    | 'execution'
    | 'window_consumption'
    | 'portfolio_snapshot'
    | 'replay'
    | 'trajectory'
    | 'outcome_label';
  source_table: string;
  source_id: string;
  evidence_hash: string;
  trajectory_id?: string | null;
  decision_id?: string | null;
  action_id?: string | null;
};

export const SELF_ITERATION_EVIDENCE_SOURCE_TABLES = {
  decision: ['decision_submissions'],
  abstention: ['agent_decision_abstentions'],
  action: ['decision_actions'],
  execution: ['trade_executions'],
  window_consumption: ['decision_window_consumptions'],
  portfolio_snapshot: ['account_snapshots'],
  replay: ['trade_replays'],
  trajectory: ['agent_trajectories', 'agent_trajectory_events'],
  outcome_label: ['agent_trajectory_labels'],
} as const satisfies Record<
  SelfIterationEvidenceRef['evidence_type'],
  readonly string[]
>;

export type SelfIterationEvidenceStatusOptions = {
  outcomeExpected: boolean;
};

export type ReflectionProposalV1 = {
  contract_version: typeof SELF_ITERATION_CONTRACT_VERSION;
  reflection_id: string;
  agent_id: string;
  reflection_type: ReflectionType;
  period_start: string;
  period_end: string;
  evidence_status: EvidenceStatus;
  facts: string[];
  diagnosis: string;
  lesson: string;
  proposed_tendency: {
    scope: TendencyScope;
    instruction: string;
  };
  judgment_strength: 'low' | 'medium' | 'high';
  evidence_refs: SelfIterationEvidenceRef[];
  generated_by?: 'platform_rule' | 'user_runtime_model';
  generator?: {
    runtime?: string;
    model?: string;
    generated_at?: string;
    evidence_pack_hash?: string;
    idempotency_key?: string;
  };
};

export type RuntimeReflectionProposalRequestV1 = {
  idempotency_key: string;
  proposal: ReflectionProposalV1;
  generator?: {
    runtime?: string;
    model?: string;
    generated_at?: string;
    evidence_pack_hash?: string;
    idempotency_key?: string;
  };
};

export type RuntimeReflectionProposalResultV1 = {
  contract_version: typeof SELF_ITERATION_CONTRACT_VERSION;
  reflection_id: string;
  proposal_id: string;
  proposal_version: number;
  lifecycle_status: 'awaiting_feedback';
  generated_by: 'user_runtime_model';
  created_at: string;
  created: boolean;
};

export type OperatorReflectionFeedbackRequestV1 = {
  proposal_id: string;
  proposal_version: number;
  action: OperatorReflectionFeedbackAction;
  idempotency_key: string;
  source_text?: string;
  normalized_tendency?: {
    scope: TendencyScope;
    instruction: string;
  };
};

export type OperatorReflectionFeedbackResultV1 = {
  contract_version: typeof SELF_ITERATION_CONTRACT_VERSION;
  feedback_id: string;
  reflection_id: string;
  proposal_id: string;
  proposal_version: number;
  action: OperatorReflectionFeedbackAction;
  normalized_tendency: {
    scope: TendencyScope;
    instruction: string;
  } | null;
  lifecycle_status: 'accepted' | 'modified' | 'rejected';
  created_at: string;
  created: boolean;
};

export type ThinkingVersionV1 = {
  contract_version: typeof SELF_ITERATION_CONTRACT_VERSION;
  agent_id: string;
  version: number;
  status: 'active' | 'superseded' | 'rolled_back';
  content: string[];
  source_feedback_ids: string[];
  previous_version: number | null;
  effective_from_window_id: string;
  content_hash: string;
};

export function canTransitionReflectionStatus(
  from: ReflectionStatus,
  to: ReflectionStatus
) {
  return (REFLECTION_STATUS_TRANSITIONS[from] as readonly ReflectionStatus[]).includes(
    to
  );
}

export function evidenceSupportsReflection(
  reflectionType: ReflectionType,
  evidenceStatus: EvidenceStatus
) {
  if (reflectionType === 'execution') {
    return (
      evidenceStatus === 'execution_complete' ||
      evidenceStatus === 'outcome_pending' ||
      evidenceStatus === 'outcome_complete'
    );
  }
  return evidenceStatus === 'outcome_complete';
}

export function isAllowedSelfIterationEvidenceSource(
  evidenceType: SelfIterationEvidenceRef['evidence_type'],
  sourceTable: string
) {
  return (SELF_ITERATION_EVIDENCE_SOURCE_TABLES[evidenceType] as readonly string[])
    .includes(sourceTable);
}

export function deriveSelfIterationEvidenceStatus(
  evidenceRefs: readonly SelfIterationEvidenceRef[],
  options: SelfIterationEvidenceStatusOptions
): EvidenceStatus {
  const evidenceTypes = new Set(evidenceRefs.map((ref) => ref.evidence_type));
  const decisionComplete = [
    'decision',
    'action',
    'execution',
    'portfolio_snapshot',
    'replay',
    'trajectory',
  ].every((type) => evidenceTypes.has(type as SelfIterationEvidenceRef['evidence_type']));
  const abstentionComplete = [
    'abstention',
    'window_consumption',
    'trajectory',
  ].every((type) => evidenceTypes.has(type as SelfIterationEvidenceRef['evidence_type']));

  if (!decisionComplete && !abstentionComplete) {
    return 'incomplete';
  }
  if (!options.outcomeExpected) {
    return 'execution_complete';
  }
  return evidenceTypes.has('outcome_label')
    ? 'outcome_complete'
    : 'outcome_pending';
}

export type ReflectionEvidencePack = {
  schema_version: 'self_iteration_storage_v1';
  contract_version: typeof SELF_ITERATION_CONTRACT_VERSION;
  reflection_id: string;
  agent_id: string;
  reflection_type: ReflectionType;
  period_start: string;
  period_end: string;
  evidence_status: EvidenceStatus;
  evidence_refs: Array<SelfIterationEvidenceRef & {
    summary: Record<string, unknown>;
    recorded_at: string;
  }>;
  pack_hash: string;
};
