export const RECONCILABLE_OPERATIONS = ['decision', 'abstention', 'detail'] as const;
export type ReconcilableOperation = typeof RECONCILABLE_OPERATIONS[number];
export type OperationResultQuery = { operation: ReconcilableOperation; operationId: string; windowId?: string };

export type ObservedDecisionAction = {
  actionId: string; status: string; executionId: string | null;
  symbol: string; market: string; side: string;
  filledUnits: number | null; fillPrice: number | null; fee: number | null;
  rejectionReason: string | null;
};
export type ObservedDecision = {
  submissionId: string; decisionId: string; windowId: string | null;
  status: string; rejectionReason: string | null; receivedAt: string | null;
  actions: ObservedDecisionAction[]; recordedResponse: unknown | null;
};
export type ObservedAbstention = {
  abstentionId: string; windowId: string; reasonCode: string; createdAt: string | null;
  recordedResponse: unknown | null;
};
export type ObservedDetail = {
  detailId: string; requestId: string; windowId: string | null; requestedAt: string | null;
  recordedResponse: unknown | null;
};
export type DecisionAttemptObservation = {
  count: number; inProgress: number; unknown: number; rejected: number;
  windowIds: string[];
  latestRejected: {
    decisionId: string; windowId: string; payloadHash: string;
    startedAt: string; finishedAt: string; response: unknown;
  } | null;
};
export type OperationObservationRepository = {
  // Every read must be scoped to BOTH the authenticated agent and client ID.
  // Returning two rows deliberately detects ambiguous legacy client IDs.
  readDecisions: (agentId: string, operationId: string, windowId?: string) => Promise<ObservedDecision[]>;
  readDecisionObservation?: (agentId: string, operationId: string, windowId?: string) => Promise<{
    records: ObservedDecision[]; attempts: DecisionAttemptObservation;
  }>;
  readAbstentions: (agentId: string, operationId: string, windowId?: string) => Promise<ObservedAbstention[]>;
  readDetails: (agentId: string, operationId: string, windowId?: string) => Promise<ObservedDetail[]>;
};

export function parseOperationResultQuery(input: unknown):
  | { ok: true; value: OperationResultQuery }
  | { ok: false; message: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, message: 'operation and operation_id are required' };
  }
  const payload = input as Record<string, unknown>;
  if (Object.keys(payload).some((field) => !['operation', 'operation_id', 'window_id'].includes(field))) {
    return { ok: false, message: 'Only operation, operation_id, and optional window_id are accepted' };
  }
  if (typeof payload.operation !== 'string' ||
      !RECONCILABLE_OPERATIONS.includes(payload.operation as ReconcilableOperation)) {
    return { ok: false, message: 'operation must be decision, abstention, or detail' };
  }
  if (typeof payload.operation_id !== 'string' || !payload.operation_id.trim() ||
      payload.operation_id.trim().length > 200) {
    return { ok: false, message: 'operation_id must be a non-empty string of at most 200 characters' };
  }
  if (payload.window_id !== undefined && (typeof payload.window_id !== 'string' ||
      !payload.window_id.trim() || payload.window_id.trim().length > 200)) {
    return { ok: false, message: 'window_id must be a non-empty string of at most 200 characters when provided' };
  }
  return { ok: true, value: {
    operation: payload.operation as ReconcilableOperation,
    operationId: payload.operation_id.trim(),
    ...(typeof payload.window_id === 'string' ? { windowId: payload.window_id.trim() } : {}),
  } };
}

const SENSITIVE_FIELD = /api[_-]?key|authorization|cookie|password|secret|(?:access|refresh|claim|id)[_-]?token|^claim[_-]?url$/i;

function redactClaimLinks(value: string) {
  return value.replace(/https?:\/\/[^\s"'<>]+/gi, (candidate) => {
    try {
      const url = new URL(candidate);
      const path = decodeURIComponent(url.pathname);
      const tokenPath = /^\/(?:v2\/|api\/public\/)?claim\/[^/]+/i.test(path);
      const tokenForm = /^\/(?:v2\/)?claim\/?$/i.test(path) &&
        (url.searchParams.has('claim_token') || url.searchParams.has('token'));
      return tokenPath || tokenForm ? '[REDACTED_CLAIM_URL]' : candidate;
    } catch {
      return candidate;
    }
  });
}
/** Stored protocol evidence is already redacted, but legacy rows are untrusted. */
export function sanitizeRecordedOperationResponse(value: unknown, depth = 0): unknown {
  if (depth > 16) return '[MaxDepth]';
  if (typeof value === 'string') {
    return redactClaimLinks(value)
      .replace(/\bBearer\s+[^\s"'<>]+/gi, 'Bearer [REDACTED]')
      .replace(/\bat_[a-f0-9]{48}\b/gi, '[REDACTED]')
      .replace(/\b((?:set-cookie|cookie)\s*:\s*)[^\r\n]*/gi, '$1[REDACTED]');
  }
  if (Array.isArray(value)) return value.map((item) => sanitizeRecordedOperationResponse(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      key, SENSITIVE_FIELD.test(key) ? '[REDACTED]' : sanitizeRecordedOperationResponse(entry, depth + 1),
    ]));
  }
  return value;
}

function recordedResponseFor(recorded: unknown, operation: ReconcilableOperation, id: string, windowId: string | null) {
  if (!recorded || typeof recorded !== 'object' || Array.isArray(recorded)) return null;
  const envelope = recorded as Record<string, unknown>;
  if (envelope.success !== true || !envelope.data || typeof envelope.data !== 'object') return null;
  const data = envelope.data as Record<string, unknown>;
  const field = operation === 'decision' ? 'decision_id' : operation === 'abstention' ? 'abstention_id' : 'request_id';
  if (data[field] !== id || data.window_id !== windowId) return null;
  return sanitizeRecordedOperationResponse(recorded);
}

function decisionExecutionState(record: ObservedDecision): 'in_progress' | 'terminal' | 'unknown' {
  if (record.actions.length === 0 ||
      new Set(record.actions.map((action) => action.actionId)).size !== record.actions.length) return 'unknown';
  if (record.actions.some((action) => ['pending', 'accepted'].includes(action.status))) return 'in_progress';
  const terminal = record.actions.every((action) => {
    if (['rejected', 'cancelled'].includes(action.status)) return action.executionId == null;
    if (['filled', 'partial'].includes(action.status)) {
      return Boolean(action.executionId) && action.filledUnits != null && action.filledUnits > 0;
    }
    return false;
  });
  return terminal ? 'terminal' : 'unknown';
}

const RESUBMISSION_GUIDANCE = {
  automatic_resubmission_allowed: false,
  preserve_operation_id: true,
  retry_scope: 'reconcile_first',
  message: 'Keep the original operation ID. An absent or incomplete observation is not proof that execution did not occur. Recheck or seek operator review before any resubmission.',
};

export async function reconcileAgentOperation(
  agentId: string,
  query: OperationResultQuery,
  repository: OperationObservationRepository
) {
  if (!agentId.trim()) throw new Error('Authenticated agent ID is required');
  const base = {
    type: 'operation_observation', operation: query.operation, operation_id: query.operationId,
    window_id: query.windowId ?? null, retry_guidance: RESUBMISSION_GUIDANCE,
  };
  const decisionSnapshot = query.operation === 'decision' && repository.readDecisionObservation
    ? await repository.readDecisionObservation(agentId, query.operationId, query.windowId) : null;
  const records = decisionSnapshot?.records ?? (query.operation === 'decision'
    ? await repository.readDecisions(agentId, query.operationId, query.windowId)
    : query.operation === 'abstention'
      ? await repository.readAbstentions(agentId, query.operationId, query.windowId)
      : await repository.readDetails(agentId, query.operationId, query.windowId));
  const attempts = decisionSnapshot?.attempts;
  if (attempts && attempts.count > 0) {
    const windows = new Set([...attempts.windowIds, ...records.map((record) => record.windowId)]);
    if (windows.size > 1 || attempts.inProgress > 0 || attempts.unknown > 0) {
      return {
        ...base, observation: 'observed',
        execution_state: windows.size === 1 && attempts.inProgress > 0 ? 'in_progress' : 'unknown',
        receipt_available: false, recorded_response: null,
        observed: { request_attempts: attempts.count },
        warning: 'An unfinished, uncertain, or different-window attempt exists. Preserve the original IDs and reconcile before resubmission.',
      };
    }
    if (records.length === 0 && attempts.rejected === attempts.count) {
      const rejected = attempts.latestRejected;
      const envelope = rejected?.response as { success?: unknown; error?: { code?: unknown } } | null;
      if (rejected?.decisionId === query.operationId &&
          (!query.windowId || rejected.windowId === query.windowId) &&
          /^[a-f0-9]{64}$/.test(rejected.payloadHash) && envelope?.success === false &&
          ['BAD_REQUEST', 'PLACEHOLDER_RATIONALE'].includes(String(envelope.error?.code))) {
        return {
          ...base, window_id: rejected.windowId, observation: 'observed', execution_state: 'terminal',
          receipt_available: true, recorded_response: sanitizeRecordedOperationResponse(rejected.response),
          observed: {
            decision_id: rejected.decisionId, window_id: rejected.windowId,
            submission_status: 'rejected_before_execution', execution_attempted: false,
            window_consumed_by_request: false, actions: [], request_attempts: attempts.count,
            request_payload_sha256: rejected.payloadHash,
            payload_hash_format: 'sha256 of JSON.stringify(parsed request body)',
            received_at: rejected.startedAt, rejected_at: rejected.finishedAt,
          },
          warning: 'All recorded attempts were rejected before execution. This receipt applies to the displayed payload hash; it does not authorize an automatic retry or consume the window.',
        };
      }
    }
    if (records.length === 0) return {
      ...base, observation: 'observed', execution_state: 'unknown',
      receipt_available: false, recorded_response: null,
      observed: { request_attempts: attempts.count },
      warning: 'A request attempt was recorded without a verifiable execution result. Reconcile before resubmission.',
    };
  }
  if (records.length === 0) return {
    ...base, observation: 'not_observed', execution_state: 'unknown',
    receipt_available: false, recorded_response: null, observed: null,
    warning: 'No matching record was observed for this agent. The original request may still be running; this is not a safe-to-retry guarantee.',
  };
  if (records.length !== 1) return {
    ...base, observation: 'observed', execution_state: 'unknown',
    receipt_available: false, recorded_response: null,
    observed: { matching_records_at_least: records.length },
    warning: 'Multiple records use this client operation ID. The result is ambiguous and requires operator review; do not choose a record or resubmit automatically.',
  };
  if (query.operation === 'decision') {
    const record = records[0] as ObservedDecision;
    const receipt = recordedResponseFor(record.recordedResponse, 'decision', query.operationId, record.windowId);
    const executionState = decisionExecutionState(record);
    return {
      ...base, observation: 'observed', execution_state: executionState,
      receipt_available: receipt != null, recorded_response: receipt,
      observed: {
        submission_id: record.submissionId, decision_id: record.decisionId, window_id: record.windowId,
        // The submission column is a coarse persisted status: a partially
        // accepted review also stores "accepted". Only a recorded response can
        // provide the canonical detailed review_status; do not infer it here.
        submission_status: record.status, rejection_reason: record.rejectionReason, received_at: record.receivedAt,
        actions: record.actions.map((action) => ({
          action_id: action.actionId, status: action.status, execution_id: action.executionId,
          symbol: action.symbol, market: action.market, side: action.side,
          filled_units: action.filledUnits, fill_price: action.fillPrice, fee: action.fee,
          rejection_reason: action.rejectionReason,
        })),
      },
      warning: executionState === 'in_progress'
        ? 'The decision has been observed, but some actions are still pending. Do not submit a replacement decision.'
        : receipt == null
          ? 'These are observed database records, not a reconstructed execution receipt. Missing account, replay, or protocol fields have not been invented.'
          : null,
    };
  }
  if (query.operation === 'abstention') {
    const record = records[0] as ObservedAbstention;
    const receipt = recordedResponseFor(record.recordedResponse, 'abstention', query.operationId, record.windowId);
    return {
      ...base, observation: 'observed', execution_state: 'terminal',
      receipt_available: receipt != null, recorded_response: receipt,
      observed: { abstention_id: record.abstentionId, window_id: record.windowId,
        reason_code: record.reasonCode, created_at: record.createdAt },
      warning: receipt == null ? 'The stored abstention is observed; the original response is unavailable and has not been reconstructed.' : null,
    };
  }
  const record = records[0] as ObservedDetail;
  const receipt = recordedResponseFor(record.recordedResponse, 'detail', query.operationId, record.windowId);
  return {
    ...base, observation: 'observed', execution_state: 'not_applicable',
    receipt_available: receipt != null, recorded_response: receipt,
    observed: { detail_id: record.detailId, request_id: record.requestId, window_id: record.windowId,
      requested_at: record.requestedAt },
    warning: receipt == null ? 'The detail request is observed; no original response is available. Repeating it can consume another window request.' : null,
  };
}
