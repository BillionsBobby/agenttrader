import type {
  RiskFreshnessStatus,
  RiskReliabilityStateCode,
} from './contracts/risk-reliability-summary.ts';
import { getTimestampFreshness } from './data-freshness.ts';
import { computePublicTrustScoreBreakdown } from './trust-score-engine.ts';

// Illustrative thresholds for small local fixtures. No hosted scoring configuration is loaded.
export const RECORD_QUALITY_VERSION = 'paper_record_quality.v1';
export const RECORD_QUALITY_RECENT_REJECTION_DAYS = 14;
export const RECORD_QUALITY_COVERAGE_DAYS = 14;
export const RECORD_QUALITY_MIN_RECENT_ACTIONS = 5;
export const RECORD_QUALITY_MIN_TOTAL_ACTIONS = 10;
export const RECORD_QUALITY_WARNING_COVERAGE_RATIO = 0.6;
export const RECORD_QUALITY_WARNING_REJECTION_RATE = 0.5;
export const RECORD_QUALITY_WARNING_REJECTION_COUNT = 3;

const FRESHNESS_THRESHOLDS = {
  freshMs: 5 * 60 * 1000,
  delayedMs: 15 * 60 * 1000,
} as const;

export function deriveRecordQualityReplayCoverage(input: {
  recentActionCount: number;
  recentReplayCount: number;
  totalActionCount: number;
  totalReplayCount: number;
}) {
  if (input.recentActionCount >= RECORD_QUALITY_MIN_RECENT_ACTIONS) {
    return input.recentReplayCount / input.recentActionCount;
  }
  if (input.totalActionCount >= RECORD_QUALITY_MIN_TOTAL_ACTIONS) {
    return input.totalReplayCount / input.totalActionCount;
  }
  return null;
}

export function normalizeRecordQualityFreshness(input: {
  heartbeatAt: string | null;
  asOfMs?: number;
  terminated: boolean;
}): RiskFreshnessStatus {
  if (input.terminated) return 'blocked';
  const freshness = getTimestampFreshness(input.heartbeatAt, FRESHNESS_THRESHOLDS, input.asOfMs);
  return freshness.level === 'fresh' || freshness.level === 'delayed' ? 'fresh' : 'stale';
}

export function normalizeRecordQualityReliability(input: {
  freshnessStatus: RiskFreshnessStatus;
  closeOnly: boolean;
  terminated: boolean;
  recentRejectedCount: number;
  rejectionRate: number | null;
  replayCoverageRatio: number | null;
  recentActionCount: number;
}): RiskReliabilityStateCode {
  if (input.terminated) return 'BLOCKED_NOT_CERTIFIABLE';

  const elevatedPressure =
    input.closeOnly ||
    input.recentRejectedCount >= RECORD_QUALITY_WARNING_REJECTION_COUNT ||
    (input.rejectionRate != null &&
      input.rejectionRate >= RECORD_QUALITY_WARNING_REJECTION_RATE) ||
    (input.recentActionCount >= RECORD_QUALITY_MIN_RECENT_ACTIONS &&
      input.replayCoverageRatio != null &&
      input.replayCoverageRatio < RECORD_QUALITY_WARNING_COVERAGE_RATIO);

  if (input.freshnessStatus === 'blocked') return 'STALE_DATA_BLOCKED';
  if (input.freshnessStatus === 'stale' && elevatedPressure) {
    return 'STALE_DATA_BLOCKED';
  }
  if (input.freshnessStatus === 'stale') return 'STALE_DATA_WARNING';
  return elevatedPressure ? 'WATCHLIST_PRESSURE' : 'HEALTHY';
}

export function buildSnapshotRecordQuality(input: {
  recentActionCount: number;
  recentReplayCount: number;
  recentRejectedCount: number;
  totalActionCount: number;
  totalReplayCount: number;
  lastHeartbeat: string | null;
  asOfMs?: number;
  closeOnly: boolean;
  terminated: boolean;
  hasDisclosure: boolean;
  hasDescription: boolean;
  hasMarketScope: boolean;
}) {
  const replayCoverageRatio = deriveRecordQualityReplayCoverage(input);
  const freshnessStatus = normalizeRecordQualityFreshness({
    heartbeatAt: input.lastHeartbeat,
    asOfMs: input.asOfMs,
    terminated: input.terminated,
  });
  const rejectionRate =
    input.recentActionCount > 0
      ? input.recentRejectedCount / input.recentActionCount
      : null;
  const reliabilityStateCode = normalizeRecordQualityReliability({
    freshnessStatus,
    closeOnly: input.closeOnly,
    terminated: input.terminated,
    recentRejectedCount: input.recentRejectedCount,
    rejectionRate,
    replayCoverageRatio,
    recentActionCount: input.recentActionCount,
  });
  const score = computePublicTrustScoreBreakdown({
    replayCoverageRatio,
    recentRejectionCount: input.recentRejectedCount,
    reliabilityStateCode,
    freshnessStatus,
    lastHeartbeat: input.lastHeartbeat,
    asOfMs: input.asOfMs,
    closeOnly: input.closeOnly,
    hasReplay: input.totalReplayCount > 0,
    hasDisclosure: input.hasDisclosure,
    hasDescription: input.hasDescription,
    hasMarketScope: input.hasMarketScope,
  }).score;

  return {
    score,
    version: RECORD_QUALITY_VERSION,
    replayCoverageRatio,
    freshnessStatus,
    recentRejectionCount: input.recentRejectedCount,
    reliabilityStateCode,
  };
}
