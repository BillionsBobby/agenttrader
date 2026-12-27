type JsonObject = Record<string, unknown>;

type CoverageStatus = 'covered' | 'partial' | 'missing';

export type LangfuseCoverageArea = {
  status: CoverageStatus;
  evidence: string[];
  gaps: string[];
};

export type TrajectoryLangfuseRecordSummary = {
  trajectory_id: string;
  event_count: number;
  label_count: number;
  event_types: string[];
  label_types: string[];
  coverage: Record<string, LangfuseCoverageArea>;
};

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null;
}

function objectArray(value: unknown) {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

function unique(values: Array<string | null>) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].sort();
}

function anyNestedKey(value: unknown, keys: Set<string>, depth = 0): boolean {
  if (depth > 8) return false;
  if (Array.isArray(value)) {
    return value.some((item) => anyNestedKey(item, keys, depth + 1));
  }
  if (!isObject(value)) return false;
  return Object.entries(value).some(
    ([key, fieldValue]) => keys.has(key) || anyNestedKey(fieldValue, keys, depth + 1)
  );
}

function area(
  status: CoverageStatus,
  evidence: string[],
  gaps: string[]
): LangfuseCoverageArea {
  return { status, evidence, gaps };
}

export function compareTrajectoryRecordToLangfuse(
  record: JsonObject
): TrajectoryLangfuseRecordSummary {
  const trajectoryId = stringValue(record.trajectory_id);
  if (!trajectoryId) throw new Error('trajectory_id is required');
  const events = objectArray(record.events);
  const labels = objectArray(record.labels);
  const eventTypes = unique(events.map((event) => stringValue(event.event_type)));
  const labelTypes = unique(
    labels.map((label) => stringValue(label.label_type) ?? stringValue(label.type))
  );
  const hasTimestamps = events.every(
    (event) => stringValue(event.occurred_at) || stringValue(event.created_at)
  );
  const hasParentCandidates = events.some(
    (event) => stringValue(event.decision_id) || stringValue(event.action_id)
  );
  const hasPayload = events.some((event) => event.payload != null || event.source_snapshot != null);
  const hasScoreValues = labels.some(
    (label) => typeof label.label_score === 'number' || typeof label.score === 'number'
  );
  const hasModel = anyNestedKey(
    record,
    new Set(['model_name', 'modelName', 'model_id', 'modelId'])
  );
  const hasUsage = anyNestedKey(
    record,
    new Set([
      'input_tokens',
      'output_tokens',
      'total_tokens',
      'prompt_tokens',
      'completion_tokens',
    ])
  );
  const hasCost = anyNestedKey(
    record,
    new Set([
      'model_cost_usd',
      'llm_cost_usd',
      'input_cost_usd',
      'output_cost_usd',
      'total_model_cost_usd',
    ])
  );
  const hasLatency = anyNestedKey(
    record,
    new Set(['generation_duration_ms', 'model_latency_ms', 'completion_start_time'])
  );
  const hasEnvironment = anyNestedKey(
    record,
    new Set(['environment', 'release', 'deployment_revision', 'service_revision'])
  );
  const hasSession = Boolean(stringValue(record.briefing_window_id));
  const hasUser = Boolean(stringValue(record.agent_id_hash));

  return {
    trajectory_id: trajectoryId,
    event_count: events.length,
    label_count: labels.length,
    event_types: eventTypes,
    label_types: labelTypes,
    coverage: {
      trace_identity: area(
        'covered',
        ['trajectory_id can map to a stable Langfuse trace id'],
        []
      ),
      observation_tree: area(
        hasParentCandidates ? 'covered' : events.length > 0 ? 'partial' : 'missing',
        [
          `${events.length} ordered events can map to observations`,
          ...(hasParentCandidates ? ['decision_id/action_id can preserve parent-child links'] : []),
        ],
        hasParentCandidates ? [] : ['no decision/action identifiers for parent-child reconstruction']
      ),
      inputs_outputs: area(
        hasPayload ? 'partial' : 'missing',
        hasPayload ? ['normalized payloads and source snapshots are available'] : [],
        ['explicit per-observation input/output roles are not normalized']
      ),
      timestamps: area(
        hasTimestamps && events.length > 0 ? 'covered' : events.length > 0 ? 'partial' : 'missing',
        hasTimestamps ? ['all events have occurred_at or created_at'] : [],
        hasTimestamps ? [] : ['one or more observations lack timestamps']
      ),
      scores: area(
        labels.length > 0 && hasScoreValues ? 'covered' : labels.length > 0 ? 'partial' : 'missing',
        labels.length > 0 ? [`${labels.length} labels can map to Langfuse scores`] : [],
        hasScoreValues ? [] : ['labels do not consistently carry numeric scores']
      ),
      session_and_user: area(
        hasSession && hasUser ? 'covered' : hasSession || hasUser ? 'partial' : 'missing',
        [
          ...(hasSession ? ['briefing_window_id can map to session id'] : []),
          ...(hasUser ? ['agent_id_hash can map to privacy-safe user id'] : []),
        ],
        [
          ...(!hasSession ? ['session id is missing'] : []),
          ...(!hasUser ? ['privacy-safe user id is missing'] : []),
        ]
      ),
      model_usage_cost: area(
        hasModel && hasUsage && hasCost ? 'covered' : hasModel || hasUsage || hasCost ? 'partial' : 'missing',
        [
          ...(hasModel ? ['model identity is present'] : []),
          ...(hasUsage ? ['token usage is present'] : []),
          ...(hasCost ? ['cost is present'] : []),
        ],
        [
          ...(!hasModel ? ['model identity is not normalized'] : []),
          ...(!hasUsage ? ['input/output token usage is missing'] : []),
          ...(!hasCost ? ['model cost is missing'] : []),
        ]
      ),
      latency: area(
        hasLatency ? 'partial' : 'missing',
        hasLatency ? ['at least one latency field is present'] : [],
        ['start/end or duration is not consistently captured per observation']
      ),
      release_environment: area(
        hasEnvironment ? 'partial' : 'missing',
        hasEnvironment ? ['at least one release/environment field is present'] : [],
        ['deployment revision and environment are not normalized on each trace']
      ),
    },
  };
}

export function buildTrajectoryLangfuseComparison(records: JsonObject[]) {
  const trajectories = records.map(compareTrajectoryRecordToLangfuse);
  const areaNames = unique(
    trajectories.flatMap((trajectory) => Object.keys(trajectory.coverage))
  );
  const coverage = Object.fromEntries(
    areaNames.map((name) => {
      const statuses = trajectories.map((trajectory) => trajectory.coverage[name].status);
      return [
        name,
        {
          covered: statuses.filter((status) => status === 'covered').length,
          partial: statuses.filter((status) => status === 'partial').length,
          missing: statuses.filter((status) => status === 'missing').length,
        },
      ];
    })
  );

  const prioritizedGaps = unique(
    trajectories.flatMap((trajectory) =>
      Object.values(trajectory.coverage).flatMap((entry) => entry.gaps)
    )
  );

  return {
    schema_version: 'agenttrader_langfuse_comparison_v1',
    generated_at: new Date().toISOString(),
    trajectory_count: trajectories.length,
    coverage,
    prioritized_gaps: prioritizedGaps,
    safe_next_step: {
      mode: 'offline_opt_in',
      recommendation:
        'Map exported records to Langfuse traces outside request handling before considering production instrumentation.',
      production_import_graph_changed: false,
    },
    trajectories,
  };
}
