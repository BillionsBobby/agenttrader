export const SELF_ITERATION_EVENT_TYPES = [
  'daily_reflection',
  'user_feedback',
  'thinking_snapshot',
] as const;

const FEEDBACK_ACTIONS = ['accept', 'reject', 'modify', 'expired'] as const;
const SECRET_KEY_PATTERN =
  /(api[_-]?key|authorization|bearer|claim[_-]?token|access[_-]?token|refresh[_-]?token|secret|password)/i;
const SECRET_VALUE_PATTERN =
  /(?:Bearer\s+[A-Za-z0-9._~+/-]+=*|at_[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{12,}|gh[opusr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})/;

type JsonObject = Record<string, unknown>;

export type SelfIterationValidationResult = {
  valid: boolean;
  errors: string[];
  warnings: string[];
  summary: {
    records: number;
    daily_reflections: number;
    feedback_events: number;
    thinking_snapshots: number;
    accepted_or_modified: number;
    latest_review_date: string | null;
    current_tendency: string | null;
    latest_thinking_version: number | null;
  };
};

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIsoTimestamp(value: unknown): value is string {
  return (
    nonEmptyString(value) &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

function uniqueNonEmptyStrings(value: unknown) {
  if (!Array.isArray(value) || !value.every(nonEmptyString)) return null;
  const normalized = value.map((item) => item.trim());
  return new Set(normalized).size === normalized.length ? normalized : null;
}

function findSensitivePath(value: unknown, path = '$', depth = 0): string | null {
  if (depth > 10) return null;
  if (typeof value === 'string') {
    return SECRET_VALUE_PATTERN.test(value) ? path : null;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const match = findSensitivePath(value[index], `${path}[${index}]`, depth + 1);
      if (match) return match;
    }
    return null;
  }
  if (!isObject(value)) return null;

  for (const [key, fieldValue] of Object.entries(value)) {
    if (SECRET_KEY_PATTERN.test(key)) return `${path}.${key}`;
    const match = findSensitivePath(fieldValue, `${path}.${key}`, depth + 1);
    if (match) return match;
  }
  return null;
}

export function parseSelfIterationJsonl(jsonl: string) {
  const records: JsonObject[] = [];
  const errors: string[] = [];
  const lines = jsonl.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line);
      if (!isObject(parsed)) {
        errors.push(`line ${index + 1}: record must be a JSON object`);
        continue;
      }
      records.push(parsed);
    } catch (error) {
      errors.push(
        `line ${index + 1}: invalid JSON (${error instanceof Error ? error.message : String(error)})`
      );
    }
  }

  return { records, errors };
}

export function validateSelfIterationRecords(
  records: JsonObject[],
  parseErrors: string[] = []
): SelfIterationValidationResult {
  const errors = [...parseErrors];
  const warnings: string[] = [];
  const eventIds = new Set<string>();
  const reflections = new Map<string, JsonObject>();
  const feedback = new Map<string, JsonObject>();
  const snapshotFeedbackIds = new Set<string>();
  const reflectionDates = new Set<string>();
  let dailyReflections = 0;
  let feedbackEvents = 0;
  let thinkingSnapshots = 0;
  let acceptedOrModified = 0;
  let latestReviewDate: string | null = null;
  let currentTendency: string | null = null;
  let latestThinkingVersion: number | null = null;

  records.forEach((record, index) => {
    const position = `record ${index + 1}`;
    const eventId = record.event_id;
    const eventType = record.event_type;
    const sensitivePath = findSensitivePath(record);

    if (!nonEmptyString(eventId)) {
      errors.push(`${position}: event_id is required`);
    } else if (eventIds.has(eventId)) {
      errors.push(`${position}: duplicate event_id ${eventId}`);
    } else {
      eventIds.add(eventId);
    }

    if (!SELF_ITERATION_EVENT_TYPES.includes(eventType as never)) {
      errors.push(`${position}: unsupported event_type ${String(eventType)}`);
      return;
    }
    if (!isIsoTimestamp(record.recorded_at)) {
      errors.push(`${position}: recorded_at must be an ISO timestamp`);
    }
    if (sensitivePath) {
      errors.push(`${position}: secret-like data found at ${sensitivePath}`);
    }

    if (eventType === 'daily_reflection') {
      dailyReflections += 1;
      if (!nonEmptyString(record.review_date) || !/^\d{4}-\d{2}-\d{2}$/.test(record.review_date)) {
        errors.push(`${position}: review_date must use YYYY-MM-DD`);
      } else {
        if (reflectionDates.has(record.review_date)) {
          errors.push(`${position}: duplicate daily reflection for ${record.review_date}`);
        }
        reflectionDates.add(record.review_date);
        if (!latestReviewDate || record.review_date > latestReviewDate) {
          latestReviewDate = record.review_date;
        }
      }
      if (!uniqueNonEmptyStrings(record.decision_ids)) {
        errors.push(`${position}: decision_ids must contain unique non-empty strings`);
      }
      for (const field of ['facts', 'diagnosis', 'reflection'] as const) {
        if (!nonEmptyString(record[field])) {
          errors.push(`${position}: ${field} is required`);
        }
      }
      if (!nonEmptyString(record.proposed_tendency)) {
        errors.push(`${position}: proposed_tendency is required`);
      }
      if (!['low', 'medium', 'high'].includes(String(record.judgment_strength))) {
        errors.push(`${position}: judgment_strength must be low, medium, or high`);
      }
      if (nonEmptyString(eventId)) reflections.set(eventId, record);
      return;
    }

    if (eventType === 'user_feedback') {
      feedbackEvents += 1;
      const action = record.action;
      const reflectionId = record.reflection_event_id;
      if (!FEEDBACK_ACTIONS.includes(action as never)) {
        errors.push(`${position}: unsupported feedback action ${String(action)}`);
      }
      if (!nonEmptyString(reflectionId) || !reflections.has(reflectionId)) {
        errors.push(`${position}: reflection_event_id must reference an earlier reflection`);
      }
      if (action === 'modify' && !nonEmptyString(record.final_tendency)) {
        errors.push(`${position}: modify feedback requires final_tendency`);
      }
      if (action === 'accept' || action === 'modify') {
        acceptedOrModified += 1;
        const reflection = nonEmptyString(reflectionId) ? reflections.get(reflectionId) : null;
        currentTendency =
          action === 'modify'
            ? (record.final_tendency as string)
            : nonEmptyString(reflection?.proposed_tendency)
              ? reflection.proposed_tendency
              : currentTendency;
      }
      if (nonEmptyString(eventId)) feedback.set(eventId, record);
      return;
    }

    thinkingSnapshots += 1;
    const version = record.version;
    if (!Number.isInteger(version) || Number(version) <= 0) {
      errors.push(`${position}: thinking snapshot version must be a positive integer`);
    } else if (latestThinkingVersion != null && Number(version) <= latestThinkingVersion) {
      errors.push(`${position}: thinking snapshot versions must increase`);
    } else {
      latestThinkingVersion = Number(version);
    }
    const content = uniqueNonEmptyStrings(record.content);
    if (!content || content.length === 0 || content.length > 5) {
      errors.push(`${position}: thinking snapshot content must contain 1-5 statements`);
    }
    const sourceFeedbackIds = uniqueNonEmptyStrings(record.source_feedback_event_ids);
    if (!sourceFeedbackIds) {
      errors.push(
        `${position}: source_feedback_event_ids must contain unique non-empty strings`
      );
    } else {
      if (sourceFeedbackIds.length < 7) {
        errors.push(`${position}: thinking snapshot requires at least 7 new accepted feedback sources`);
      }
      for (const sourceId of sourceFeedbackIds) {
        const source = feedback.get(sourceId);
        if (!source || (source.action !== 'accept' && source.action !== 'modify')) {
          errors.push(`${position}: snapshot source ${String(sourceId)} is not earlier accepted feedback`);
        } else if (snapshotFeedbackIds.has(sourceId)) {
          errors.push(`${position}: snapshot source ${sourceId} was already used by an earlier snapshot`);
        } else {
          snapshotFeedbackIds.add(sourceId);
        }
      }
    }
  });

  if (records.length === 0) warnings.push('no self-iteration records found');
  if (dailyReflections > 0 && feedbackEvents === 0) {
    warnings.push('daily reflections exist but no operator feedback has been recorded');
  }
  if (acceptedOrModified >= 7 && thinkingSnapshots === 0) {
    warnings.push('seven or more accepted reviews exist without a thinking snapshot');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      records: records.length,
      daily_reflections: dailyReflections,
      feedback_events: feedbackEvents,
      thinking_snapshots: thinkingSnapshots,
      accepted_or_modified: acceptedOrModified,
      latest_review_date: latestReviewDate,
      current_tendency: currentTendency,
      latest_thinking_version: latestThinkingVersion,
    },
  };
}
