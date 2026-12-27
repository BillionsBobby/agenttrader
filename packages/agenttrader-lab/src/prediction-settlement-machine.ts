import { createHash } from 'node:crypto';

// Pure classification + transition rules for prediction settlement.
// Kept free of database imports so the full state space is unit-testable.
//
// Lifecycle (one row per instrument in prediction_settlements):
//
//   pending_resolution -> resolved -> settled
//                       \-> voided
//   resolved | settled -> resolution_disputed   (feed changes its answer)
//
// Shadow mode stops at `resolved` (observe only); `settled` requires the
// main prediction flag because it mutates positions and account cash.

export type PredictionSettlementState =
  | 'pending_resolution'
  | 'resolved'
  | 'settled'
  | 'voided'
  | 'resolution_disputed';

export type PredictionInstrumentMetadata = {
  active?: boolean;
  closed?: boolean;
  acceptingOrders?: boolean;
  marketStatus?: string;
  resolvesAt?: string;
  resolvedOutcomeId?: string | null;
  title?: string | null;
  eventTitle?: string | null;
  outcomes?: Array<{ id?: string | null; name?: string; price?: number | null }>;
};

export type PredictionInstrumentClassification =
  | { kind: 'unresolved' }
  | { kind: 'voided' }
  | { kind: 'resolvable'; resolvedOutcomeId: string };

export function normalizePredictionInstrumentMetadata(
  raw: unknown
): PredictionInstrumentMetadata | null {
  if (!raw) {
    return null;
  }

  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object'
        ? (parsed as PredictionInstrumentMetadata)
        : null;
    } catch {
      return null;
    }
  }

  return typeof raw === 'object' ? (raw as PredictionInstrumentMetadata) : null;
}

export function classifyPredictionInstrument(
  metadata: PredictionInstrumentMetadata | null,
  nowMs: number
): PredictionInstrumentClassification {
  const marketStatus = (metadata?.marketStatus ?? '').toLowerCase();
  if (marketStatus === 'voided' || marketStatus === 'cancelled' || marketStatus === 'canceled') {
    return { kind: 'voided' };
  }

  const resolvesAt = metadata?.resolvesAt ? Date.parse(metadata.resolvesAt) : Number.NaN;
  const resolvedOutcomeId = metadata?.resolvedOutcomeId ?? null;
  if (!Number.isFinite(resolvesAt) || resolvesAt > nowMs || !resolvedOutcomeId) {
    return { kind: 'unresolved' };
  }

  return { kind: 'resolvable', resolvedOutcomeId };
}

// A dispute is the feed changing its already-recorded answer. Never settle a
// disputed instrument automatically; it needs manual review.
export function detectResolutionDispute(
  recordedOutcomeId: string | null | undefined,
  currentOutcomeId: string | null | undefined
) {
  return Boolean(
    recordedOutcomeId && currentOutcomeId && recordedOutcomeId !== currentOutcomeId
  );
}

// Deterministic hash of the resolution snapshot so evidence pages (and
// auditors) can verify the stored resolution has not been rewritten.
export function computeResolutionEvidenceHash(payload: unknown) {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
  return `{${entries.join(',')}}`;
}

export type PredictionTradabilityVerdict =
  | { tradable: true }
  | {
      tradable: false;
      reason:
        | 'market_voided'
        | 'market_resolved'
        | 'settlement_disputed'
        | 'incomplete_outcome_book'
        | 'stale_quote';
    };

export const PREDICTION_MAX_QUOTE_AGE_MS = 60 * 60 * 1000;

// Gate for NEW prediction buys (plan §2.2/B4): an event that already has an
// answer, a disputed settlement, a one-sided outcome book, or a stale quote
// must not accept new exposure. Instruments we have no record of pass
// through — execution-level quote checks still apply downstream.
export function evaluatePredictionTradability(input: {
  metadata: PredictionInstrumentMetadata | null;
  settlementState: PredictionSettlementState | null;
  latestQuoteTsMs: number | null;
  nowMs: number;
  maxQuoteAgeMs?: number;
}): PredictionTradabilityVerdict {
  const classification = classifyPredictionInstrument(input.metadata, input.nowMs);
  if (classification.kind === 'voided' || input.settlementState === 'voided') {
    return { tradable: false, reason: 'market_voided' };
  }
  if (
    classification.kind === 'resolvable' ||
    input.settlementState === 'resolved' ||
    input.settlementState === 'settled'
  ) {
    return { tradable: false, reason: 'market_resolved' };
  }
  if (input.settlementState === 'resolution_disputed') {
    return { tradable: false, reason: 'settlement_disputed' };
  }

  const pricedOutcomes = (input.metadata?.outcomes ?? []).filter(
    (outcome) => outcome?.price != null
  );
  if (pricedOutcomes.length < 2) {
    return { tradable: false, reason: 'incomplete_outcome_book' };
  }

  const maxQuoteAgeMs = input.maxQuoteAgeMs ?? PREDICTION_MAX_QUOTE_AGE_MS;
  if (input.latestQuoteTsMs == null || input.nowMs - input.latestQuoteTsMs > maxQuoteAgeMs) {
    return { tradable: false, reason: 'stale_quote' };
  }

  return { tradable: true };
}

const ALLOWED_TRANSITIONS: Record<PredictionSettlementState, PredictionSettlementState[]> = {
  pending_resolution: ['resolved', 'voided'],
  resolved: ['settled', 'resolution_disputed'],
  settled: ['resolution_disputed'],
  voided: [],
  resolution_disputed: [],
};

export function isAllowedSettlementTransition(
  from: PredictionSettlementState,
  to: PredictionSettlementState
) {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}
