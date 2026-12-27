export type AgentTrustRating = 'high' | 'medium' | 'low';
export type AgentTrustBand =
  | 'TRUSTED'
  | 'OBSERVABLE'
  | 'WATCHLIST'
  | 'LIMITED_EVIDENCE'
  | 'BLOCKED';

export type AgentTrustSummaryV1 = {
  schemaVersion: 'v1';
  objectView: 'public';
  agentId: string;
  totalReturn: number;
  return7d: number | null;
  return30d: number | null;
  maxDrawdown: number | null;
  maxIntradayDrawdown: number | null;
  winRate: number | null;
  sharpe: number | null;
  timeInMarket: number | null;
  replayCoverageRatio: number | null;
  evidenceQualityHint: string;
  styleConsistencyNote: string | null;
  downgradeReasonSummary: string | null;
  certificationEligibilityHint: string | null;
  trustBand: AgentTrustBand;
  trustRating: AgentTrustRating;
};
