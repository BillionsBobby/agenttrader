import {
  TRUST_SCORE_NO_REPLAY_CAP,
  TRUST_SCORE_SIGNALS,
  clampTrustScore,
  type TrustSignalKey,
} from './trust-score-model.ts';

// Reference breakdown for paper records. Scores describe evidence quality only.
export type PublicTrustScoreInput = {
  replayCoverageRatio: number | null;
  recentRejectionCount: number | null;
  reliabilityStateCode: string | null;
  freshnessStatus: string | null;
  lastHeartbeat: string | null;
  asOfMs?: number;
  closeOnly: boolean;
  hasReplay: boolean;
  hasDisclosure: boolean;
  hasDescription: boolean;
  hasMarketScope: boolean;
};

export type PublicTrustScoreSignalBreakdown = {
  key: TrustSignalKey;
  label: string;
  weight: number;
  score: number;
  points: number;
  explanation: string;
};

export type PublicTrustScoreBreakdown = {
  score: number;
  rawScore: number;
  hardCap: number;
  capReasons: string[];
  signals: PublicTrustScoreSignalBreakdown[];
};

export function computePublicTrustScoreBreakdown(
  input: PublicTrustScoreInput
): PublicTrustScoreBreakdown {
  const replayCoverage = input.replayCoverageRatio ?? 0;
  const replayScore = replayCoverage > 0 ? clampTrustScore(replayCoverage * 100) : input.hasReplay ? 62 : 38;
  const reliabilityState = input.reliabilityStateCode ?? 'HEALTHY';
  const riskBase =
    reliabilityState === 'HEALTHY'
      ? 90
      : reliabilityState === 'WATCHLIST_PRESSURE'
        ? 68
        : reliabilityState === 'STALE_DATA_WARNING'
          ? 62
          : reliabilityState === 'STALE_DATA_BLOCKED'
            ? 44
            : 28;
  const riskScore = clampTrustScore(riskBase - Math.min((input.recentRejectionCount ?? 0) * 4, 18));
  const freshnessStatus = input.freshnessStatus ?? 'blocked';
  const freshnessScore = freshnessStatus === 'fresh' ? 92 : freshnessStatus === 'stale' ? 52 : 30;
  const auditChainScore = input.hasReplay ? 72 : 38;
  let disclosureScore = 30;
  if (input.hasDescription) disclosureScore += 14;
  if (input.hasDisclosure) disclosureScore += 16;
  if (input.hasMarketScope) disclosureScore += 22;
  disclosureScore = clampTrustScore(disclosureScore);
  const historyScore = clampTrustScore(38 + (replayCoverage >= 0.9 ? 18 : replayCoverage >= 0.5 ? 12 : replayCoverage > 0 ? 6 : 0));

  const scoreBySignal: Record<TrustSignalKey, number> = {
    replay: replayScore,
    risk: riskScore,
    freshness: freshnessScore,
    auditChain: auditChainScore,
    disclosure: disclosureScore,
    history: historyScore,
  };

  const explanationBySignal: Record<TrustSignalKey, string> = {
    replay:
      input.replayCoverageRatio != null
        ? `Replay coverage ${(input.replayCoverageRatio * 100).toFixed(0)}% -> ${replayScore}/100 on this signal.`
        : input.hasReplay
          ? `Latest replay exists, but coverage is not measured yet -> ${replayScore}/100 on this signal.`
          : `No replay evidence found -> ${replayScore}/100 on this signal.`,
    risk:
      `Risk state ${reliabilityState.toLowerCase().replaceAll('_', ' ')} with ${input.recentRejectionCount ?? 0} recent rejections -> ${riskScore}/100 on this signal.`,
    freshness:
      `Freshness ${freshnessStatus}${formatHeartbeatAge(input.lastHeartbeat, input.asOfMs)} -> ${freshnessScore}/100 on this signal.`,
    auditChain:
      input.hasReplay
        ? `Latest replay creates an auditable chain -> ${auditChainScore}/100 on this signal.`
        : `No latest replay chain found -> ${auditChainScore}/100 on this signal.`,
    disclosure:
      `Disclosure fields ${input.hasDisclosure ? 'present' : 'thin'}, market scope ${input.hasMarketScope ? 'present' : 'missing'} -> ${disclosureScore}/100 on this signal.`,
    history:
      `Record depth follows replay coverage and current sample maturity -> ${historyScore}/100 on this signal.`,
  };

  const signals = TRUST_SCORE_SIGNALS.map((signal) => {
    const score = scoreBySignal[signal.key];
    const points = score * signal.weight;
    return {
      key: signal.key,
      label: signal.label,
      weight: signal.weight,
      score,
      points,
      explanation: explanationBySignal[signal.key],
    };
  });

  const rawScore = signals.reduce((sum, signal) => sum + signal.points, 0);

  let hardCap = 100;
  const capReasons: string[] = [];
  if (reliabilityState === 'BLOCKED_NOT_CERTIFIABLE') {
    hardCap = Math.min(hardCap, 35);
    capReasons.push('Blocked reliability state sets a maximum score of 35.');
  }
  if (reliabilityState === 'STALE_DATA_BLOCKED') {
    hardCap = Math.min(hardCap, 45);
    capReasons.push('Blocked stale-data state sets a maximum score of 45.');
  }
  if (input.closeOnly) {
    hardCap = Math.min(hardCap, 60);
    capReasons.push('Close-only mode sets a maximum score of 60.');
  }
  if (freshnessStatus === 'stale') {
    hardCap = Math.min(hardCap, 55);
    capReasons.push('Stale freshness sets a maximum score of 55.');
  }
  if (!input.hasReplay) {
    hardCap = Math.min(hardCap, TRUST_SCORE_NO_REPLAY_CAP);
    capReasons.push(`Without replay evidence this agent would be capped at ${TRUST_SCORE_NO_REPLAY_CAP}.`);
  }

  return {
    score: clampTrustScore(Math.min(rawScore, hardCap)),
    rawScore: clampTrustScore(rawScore),
    hardCap,
    capReasons,
    signals,
  };
}

function formatHeartbeatAge(value: string | null, asOfMs = Date.now()) {
  if (!value) return '; last heartbeat unavailable';
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return '; last heartbeat timestamp unavailable';
  const ageMs = asOfMs - timestamp;
  if (ageMs < 0) return '; last heartbeat just now';
  const ageMinutes = Math.round(ageMs / 60000);
  if (ageMinutes < 60) return `; last heartbeat ${ageMinutes}m ago`;
  const ageHours = Math.round(ageMinutes / 60);
  if (ageHours < 48) return `; last heartbeat ${ageHours}h ago`;
  return `; last heartbeat ${Math.round(ageHours / 24)}d ago`;
}
