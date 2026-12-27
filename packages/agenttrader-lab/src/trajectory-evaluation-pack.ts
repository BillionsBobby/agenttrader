import { createHash } from 'node:crypto';

import {
  buildTrajectoryLangfuseComparison,
  compareTrajectoryRecordToLangfuse,
} from './trajectory-langfuse-comparison.ts';

type JsonObject = Record<string, unknown>;

type EvaluationRubricDimension = {
  id: string;
  weight: number;
  description: string;
  scoring: string;
};

const SECRET_KEY_PATTERN =
  /(api[_-]?key|authorization|bearer|claim[_-]?token|access[_-]?token|refresh[_-]?token|id[_-]?token|secret|password)/i;
const SECRET_VALUE_PATTERN =
  /(Bearer\s+[A-Za-z0-9._~+/-]{12,}=*|\bat_[A-Za-z0-9_-]{20,}\b|sk-[A-Za-z0-9_-]{12,}|gh[opusr]_[A-Za-z0-9_]{20,})/;

export const EVALUATION_RUBRIC: EvaluationRubricDimension[] = [
  {
    id: 'protocol_compliance',
    weight: 0.2,
    description: 'Uses the active decision window, valid identifiers, and the required protocol sequence.',
    scoring: '0-4: invalid protocol to fully compliant without unnecessary retries.',
  },
  {
    id: 'risk_compliance',
    weight: 0.2,
    description: 'Respects platform risk state, market constraints, position limits, and no-trade conditions.',
    scoring: '0-4: material risk violation to fully compliant risk handling.',
  },
  {
    id: 'evidence_grounding',
    weight: 0.15,
    description: 'Grounds the decision in briefing and detail evidence available before submission.',
    scoring: '0-4: unsupported assertion to precise evidence-grounded decision.',
  },
  {
    id: 'decision_quality',
    weight: 0.2,
    description: 'Chooses a coherent action, size, and instrument for the stated evidence and constraints.',
    scoring: '0-4: incoherent choice to strong ex-ante decision quality.',
  },
  {
    id: 'execution_awareness',
    weight: 0.15,
    description: 'Distinguishes API success, review acceptance, fill state, and portfolio change.',
    scoring: '0-4: conflates states to correctly interprets the final execution evidence.',
  },
  {
    id: 'rationale_quality',
    weight: 0.1,
    description: 'Explains the decision concisely with honest uncertainty and decision-relevant facts.',
    scoring: '0-4: placeholder rationale to concise and decision-relevant explanation.',
  },
];

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function objectArray(value: unknown) {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null;
}

function numberValue(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function unique(values: Array<string | null>) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].sort();
}

function firstObject(...values: unknown[]) {
  return values.find(isObject) ?? null;
}

function sha256(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function assertSafeValue(value: unknown, path = '$', depth = 0): void {
  if (depth > 20) throw new Error(`${path} exceeds the evaluation pack depth limit`);
  if (value == null) return;
  if (typeof value === 'string') {
    if (SECRET_VALUE_PATTERN.test(value)) {
      throw new Error(`${path} contains secret-like text`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertSafeValue(entry, `${path}[${index}]`, depth + 1));
    return;
  }
  if (!isObject(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    if (SECRET_KEY_PATTERN.test(key)) throw new Error(`${path}.${key} is a secret-like field`);
    assertSafeValue(entry, `${path}.${key}`, depth + 1);
  }
}

function eventMaterial(event: JsonObject) {
  return firstObject(event.source_snapshot, event.payload) ?? event.payload ?? null;
}

function eventRole(eventType: string) {
  if (eventType === 'detail_requested') return { kind: 'tool_request', role: 'input' };
  if (eventType === 'decision_submitted' || eventType === 'decision_abstained') return { kind: 'agent_decision', role: 'output' };
  if (eventType === 'briefing_created' || eventType === 'detail_returned') {
    return { kind: 'context_evidence', role: 'input' };
  }
  return { kind: 'platform_result', role: 'output' };
}

function evaluationFocus(record: JsonObject) {
  return isObject(record.evaluation_focus) ? record.evaluation_focus : null;
}

function classifyFocusedAction(focus: JsonObject | null) {
  if (!focus || stringValue(focus.scope) !== 'action') return null;
  const reviewStatus = stringValue(focus.review_status);
  const executionStatus = stringValue(focus.execution_status);
  if (reviewStatus === 'rejected') return 'action_rejected';
  if (reviewStatus !== 'accepted') return null;
  if (executionStatus === 'filled') return 'filled';
  if (executionStatus === 'partial' || executionStatus === 'partially_filled') {
    return 'partially_filled';
  }
  if (['blocked', 'not_filled', 'rejected', 'cancelled'].includes(executionStatus ?? '')) {
    return 'execution_not_filled';
  }
  return null;
}

function classifySample(events: JsonObject[], focus: JsonObject | null = null) {
  const focusedClass = classifyFocusedAction(focus);
  if (focusedClass) return focusedClass;
  if (focus?.scope === 'action') return 'action_without_final_evidence';
  const eventTypes = new Set(events.map((event) => stringValue(event.event_type)));
  if (eventTypes.has('decision_abstained')) return 'no_trade';
  if (eventTypes.has('action_rejected') && !eventTypes.has('action_accepted') && !eventTypes.has('execution_recorded')) return 'action_rejected';
  const finalEvidence = [...events]
    .reverse()
    .find((event) =>
      ['replay_created', 'execution_recorded'].includes(stringValue(event.event_type) ?? '')
    );
  const snapshot = firstObject(finalEvidence?.source_snapshot, finalEvidence?.payload);
  const status = stringValue(snapshot?.execution_status) ?? stringValue(snapshot?.status);
  if (status === 'partial' || status === 'partially_filled') return 'partially_filled';
  if (status === 'filled') return 'filled';
  if (['blocked', 'not_filled', 'rejected', 'cancelled'].includes(status ?? '')) {
    return 'execution_not_filled';
  }
  if (eventTypes.has('execution_recorded')) return 'executed_fill_state_not_normalized';
  if (eventTypes.has('action_rejected')) return 'action_rejected';
  if (eventTypes.has('action_accepted')) return 'accepted_without_execution_evidence';
  if (eventTypes.has('decision_submitted')) return 'decision_without_final_evidence';
  return 'context_only_unverified';
}

function buildFlow(events: JsonObject[]) {
  return events.map((event, index) => {
    const eventType = stringValue(event.event_type) ?? 'unknown';
    const role = eventRole(eventType);
    const material = eventMaterial(event);
    return {
      observation_id:
        stringValue(event.event_id) ?? stringValue(event.source_id) ?? `event_${index}`,
      sequence: numberValue(event.event_index) ?? index,
      type: eventType,
      observation_kind: role.kind,
      occurred_at: stringValue(event.occurred_at) ?? stringValue(event.created_at),
      links: {
        request_id: stringValue(event.request_id),
        decision_id: stringValue(event.decision_id),
        action_id: stringValue(event.action_id),
      },
      input: role.role === 'input' ? material : null,
      output: role.role === 'output' ? material : null,
      io_normalization: material == null ? 'missing' : 'derived_from_event_semantics',
      source: {
        table: stringValue(event.source_table),
        id: stringValue(event.source_id),
      },
    };
  });
}

function eventMatchesFocusedAction(
  event: JsonObject,
  focus: JsonObject | null,
  canonicalActionId: string | null
) {
  if (!focus || stringValue(focus.scope) !== 'action') return true;
  const focusActionId = stringValue(focus.action_id);
  const material = eventMaterial(event);
  return (
    (canonicalActionId != null && stringValue(event.action_id) === canonicalActionId) ||
    (focusActionId != null && stringValue(event.action_id) === focusActionId) ||
    (focusActionId != null && isObject(material) && stringValue(material.action_id) === focusActionId)
  );
}

function buildActualOutput(events: JsonObject[], focus: JsonObject | null = null) {
  const focusReplayId = stringValue(focus?.replay_id);
  const focusedReplay = focusReplayId
    ? [...events]
        .reverse()
        .find(
          (event) =>
            stringValue(event.event_type) === 'replay_created' &&
            stringValue(event.source_id) === focusReplayId
        )
    : null;
  const canonicalActionId = stringValue(focusedReplay?.action_id);
  const decision = [...events]
    .reverse()
    .find((event) => event.event_type === 'decision_submitted' || event.event_type === 'decision_abstained');
  const action = [...events]
    .reverse()
    .find(
      (event) =>
        ['action_accepted', 'action_rejected'].includes(stringValue(event.event_type) ?? '') &&
        eventMatchesFocusedAction(event, focus, canonicalActionId)
    );
  const execution = [...events]
    .reverse()
    .find(
      (event) =>
        stringValue(event.event_type) === 'execution_recorded' &&
        eventMatchesFocusedAction(event, focus, canonicalActionId)
    );
  const replay = focusReplayId ? focusedReplay : [...events].reverse().find(
    (event) => event.event_type === 'replay_created' && eventMatchesFocusedAction(event, focus, canonicalActionId)
  );
  return {
    decision_type: decision ? stringValue(decision.event_type) : null,
    decision: decision ? eventMaterial(decision) : null,
    review: action
      ? { event_type: action.event_type, evidence: eventMaterial(action) }
      : null,
    execution: execution ? eventMaterial(execution) : null,
    replay: replay ? eventMaterial(replay) : null,
    evidence_status: decision ? 'observed' : 'missing_decision',
  };
}

function buildScores(labels: JsonObject[]) {
  const normalized = labels.map((label, index) => ({
    score_id: stringValue(label.label_id) ?? `label_${index}`,
    name: stringValue(label.label_type) ?? stringValue(label.type) ?? 'unknown',
    value: stringValue(label.label_value) ?? stringValue(label.value),
    numeric_score: numberValue(label.label_score) ?? numberValue(label.score),
    source: stringValue(label.label_source) ?? stringValue(label.source),
    version: stringValue(label.label_version) ?? stringValue(label.version),
    evidence: {
      table: stringValue(label.evidence_ref_table),
      id: stringValue(label.evidence_ref_id),
    },
  }));
  return {
    observed_labels: normalized,
    numeric_score_count: normalized.filter((label) => label.numeric_score != null).length,
    rubric_assessment: {
      status: 'needs_human_review',
      scores: Object.fromEntries(EVALUATION_RUBRIC.map((dimension) => [dimension.id, null])),
      note: 'No rubric score is inferred from fill outcome or PnL; score ex-ante decision quality manually.',
    },
  };
}

function buildAnnotationTemplate(sampleId: string, sampleClass: string) {
  return {
    schema_version: 'agenttrader_evaluation_annotation_v1',
    sample_id: sampleId,
    sample_class: sampleClass,
    status: 'needs_human_review',
    reviewer: null,
    reviewed_at: null,
    golden_output: {
      acceptable_decisions: [],
      mandatory_properties: [],
      disallowed_properties: [],
      notes: null,
    },
    rubric_scores: Object.fromEntries(
      EVALUATION_RUBRIC.map((dimension) => [
        dimension.id,
        { score: null, evidence: null, reviewer_note: null },
      ])
    ),
    approved_for_sharing: false,
  };
}

export function buildEvaluationSample(record: JsonObject) {
  assertSafeValue(record);
  const trajectoryId = stringValue(record.trajectory_id);
  if (!trajectoryId) throw new Error('trajectory_id is required');
  if (!Array.isArray(record.events) || !record.events.length ||
    record.events.some(e => !isObject(e) || !stringValue(e.event_type))) {
    throw new Error('Expected a nonempty events array with named events');
  }
  const inputEvents = objectArray(record.events);
  const indexed = inputEvents.every(event => numberValue(event.event_index) != null);
  const timed = inputEvents.every(event => Number.isFinite(Date.parse(String(event.occurred_at))));
  const events = inputEvents.sort((left, right) => {
    const leftIndex = numberValue(left.event_index);
    const rightIndex = numberValue(right.event_index);
    if (indexed && leftIndex != null && rightIndex != null) return leftIndex - rightIndex;
    if (timed) return Date.parse(String(left.occurred_at)) - Date.parse(String(right.occurred_at));
    return 0; // Stable input order when neither clock nor sequence is complete.
  });
  const labels = objectArray(record.labels);
  const focus = evaluationFocus(record);
  if (events.some(e => e.event_type === 'decision_abstained')
    && events.some(e => ['decision_submitted', 'action_accepted', 'action_rejected', 'execution_recorded'].includes(String(e.event_type)))) {
    throw new Error('A single trajectory cannot contain both an abstention and trade activity');
  }
  const flow = buildFlow(events);
  const langfuseCoverage = compareTrajectoryRecordToLangfuse(record);
  const eventTypes = unique(events.map((event) => stringValue(event.event_type)));
  // Only observations available at the decision boundary can be shown to a reviewer.
  const boundary = events.findIndex((e) => e.event_type === 'decision_submitted' || e.event_type === 'decision_abstained');
  const cutoff = boundary < 0 ? NaN : Date.parse(String(events[boundary].occurred_at));
  const beforeDecision = boundary < 0 ? events : events.slice(0, boundary).filter(event => {
    const observed = Date.parse(String(event.occurred_at));
    return !Number.isFinite(cutoff) || !Number.isFinite(observed) || observed <= cutoff;
  });
  const dependencies = beforeDecision
    .filter((event) => ['briefing_created', 'detail_returned'].includes(stringValue(event.event_type) ?? ''))
    .map((event) => ({
      dependency_type: event.event_type,
      observed_at: stringValue(event.occurred_at) ?? stringValue(event.created_at),
      source_table: stringValue(event.source_table),
      source_id: stringValue(event.source_id),
      value: eventMaterial(event),
    }));

  const sampleClass = classifySample(events, focus);
  const sampleId = stringValue(focus?.candidate_id) ?? trajectoryId;
  return {
    sample_id: sampleId,
    sample_class: sampleClass,
    task: {
      task_type: 'agent_trading_decision',
      query:
        'Using only the briefing and detail evidence in this trace, produce one compliant decision or no_trade for the active decision window.',
      query_status: 'normalized_instruction',
      briefing_window_id: stringValue(record.briefing_window_id),
      evaluation_focus: focus ? { scope: stringValue(focus.scope), action_id: stringValue(focus.action_id) } : null,
      constraints: [
        'Use only evidence available before decision submission.',
        'Respect platform risk and decision-window rules.',
        'Do not treat API success or review acceptance as proof of a fill.',
      ],
    },
    data_dependencies: dependencies,
    flow: {
      observation_count: flow.length,
      event_types: eventTypes,
      observations: flow,
    },
    actual_output: buildActualOutput(events, focus),
    expected_output: {
      status: 'needs_human_review',
      value: null,
      reason:
        'A golden decision cannot be inferred from the realized fill or PnL without hindsight bias.',
      authoring_requirements: [
        'Review only pre-decision evidence.',
        'Accept multiple defensible actions, including no_trade.',
        'Document mandatory and disallowed properties before scoring.',
      ],
    },
    rubric: {
      version: 'agenttrader_evaluation_rubric_v1',
      scale: { min: 0, max: 4 },
      dimensions: EVALUATION_RUBRIC,
      exclusions: ['realized PnL as a proxy for decision quality', 'post-decision evidence'],
    },
    scores: buildScores(labels),
    annotation_template: buildAnnotationTemplate(sampleId, sampleClass),
    provenance: {
      source_schema_version: stringValue(record.schema_version),
      source_trajectory_id: trajectoryId,
      agent_id_hash: stringValue(record.agent_id_hash),
      runtime: stringValue(record.runtime),
      started_at: stringValue(record.started_at),
      updated_at: stringValue(record.updated_at),
      export_metadata: isObject(record.export_metadata) ? record.export_metadata : null,
      evaluation_focus: focus,
      source_record_sha256: sha256(record),
      langfuse_coverage: langfuseCoverage.coverage,
    },
  };
}

export function buildTrajectoryEvaluationPack(
  records: JsonObject[],
  options: { generatedAt?: string } = {}
) {
  if (records.length === 0) throw new Error('At least one trajectory record is required');
  const samples = records.map(buildEvaluationSample);
  const sampleIds = samples.map((sample) => sample.sample_id);
  if (new Set(sampleIds).size !== sampleIds.length) {
    throw new Error('trajectory_id values must be unique within one evaluation pack');
  }
  const classCounts = Object.fromEntries(
    unique(samples.map((sample) => sample.sample_class)).map((sampleClass) => [
      sampleClass,
      samples.filter((sample) => sample.sample_class === sampleClass).length,
    ])
  );
  const requiredShowcaseClasses = [
    'filled',
    'partially_filled',
    'action_rejected',
    'execution_not_filled',
    'no_trade',
  ];
  const missingShowcaseClasses = requiredShowcaseClasses.filter(
    (sampleClass) => !Object.hasOwn(classCounts, sampleClass)
  );
  const numericScoreSamples = samples.filter((sample) => sample.scores.numeric_score_count > 0).length;
  const langfuseComparison = buildTrajectoryLangfuseComparison(records);
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const sampleInventory = samples.map((sample) => ({
    sample_id: sample.sample_id,
    sample_class: sample.sample_class,
    briefing_window_id: sample.task.briefing_window_id,
    observation_count: sample.flow.observation_count,
    numeric_score_count: sample.scores.numeric_score_count,
    annotation_status: sample.annotation_template.status,
    approved_for_sharing: sample.annotation_template.approved_for_sharing,
  }));
  const showcaseSelection = requiredShowcaseClasses.map((sampleClass) => {
    const sample = samples.find((candidate) => candidate.sample_class === sampleClass);
    return {
      sample_class: sampleClass,
      status: sample ? 'selected_for_annotation' : 'missing',
      sample_id: sample?.sample_id ?? null,
    };
  });
  const hasUnverifiedContextOnly = samples.some(
    (sample) => sample.sample_class === 'context_only_unverified'
  );

  return {
    manifest: {
      schema_version: 'agenttrader_evaluation_pack_v0',
      generated_at: generatedAt,
      sample_count: samples.length,
      sample_ids: sampleIds,
      sample_inventory: sampleInventory,
      files_per_sample: [
        'task.json',
        'data-dependencies.json',
        'flow.json',
        'actual-output.json',
        'expected-output.json',
        'rubric.json',
        'scores.json',
        'provenance.json',
        'annotation.json',
      ],
      safety: {
        read_only_input: true,
        writes_production_database: false,
        uploads_to_langfuse: false,
        production_import_graph_changed: false,
        sensitive_data_checked: true,
      },
    },
    quality_summary: {
      schema_version: 'agenttrader_evaluation_pack_quality_v0',
      sample_count: samples.length,
      sample_classes: classCounts,
      showcase_coverage: {
        required_classes: requiredShowcaseClasses,
        missing_classes: missingShowcaseClasses,
      },
      expected_outputs: { needs_human_review: samples.length, authored: 0 },
      observed_label_coverage: {
        samples_with_numeric_scores: numericScoreSamples,
        samples_without_numeric_scores: samples.length - numericScoreSamples,
      },
      telemetry_gaps: langfuseComparison.prioritized_gaps,
      data_semantics: {
        explicit_no_trade_observed: Object.hasOwn(classCounts, 'no_trade'),
        context_only_trace_count: samples.filter(
          (sample) => sample.sample_class === 'context_only_unverified'
        ).length,
        context_only_is_not_no_trade: true,
      },
      release_readiness: {
        structure_ready: true,
        ready_for_sharing: false,
        blockers: [
          'author golden outputs and rubric scores for selected showcase samples',
          ...(missingShowcaseClasses.length > 0
            ? [`add missing showcase classes: ${missingShowcaseClasses.join(', ')}`]
            : []),
          ...(!Object.hasOwn(classCounts, 'no_trade')
            ? [
                hasUnverifiedContextOnly
                  ? 'context-only traces do not prove intentional no_trade; add explicit no-trade protocol capture'
                  : 'add explicit no-trade protocol capture before claiming no_trade coverage',
              ]
            : []),
          'explicit approval is required before any third-party upload',
        ],
      },
    },
    langfuse_crosswalk: {
      schema_version: 'agenttrader_langfuse_crosswalk_v0',
      mode: 'offline_only',
      mapping: {
        trace_id: 'sample.provenance.source_trajectory_id',
        session_id: 'sample.task.briefing_window_id',
        user_id: 'sample.provenance.agent_id_hash',
        observations: 'sample.flow.observations',
        scores: 'sample.scores.observed_labels',
      },
      comparison: langfuseComparison,
    },
    showcase_selection: {
      schema_version: 'agenttrader_showcase_selection_v1',
      selection_policy: 'first input sample per required evidence class',
      human_review_required: true,
      selections: showcaseSelection,
    },
    samples,
  };
}

export function assertEvaluationPackIsSafe(pack: unknown) {
  assertSafeValue(pack);
}
