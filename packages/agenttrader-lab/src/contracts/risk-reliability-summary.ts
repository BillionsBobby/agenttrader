export type RiskReliabilityStateCode =
  | 'HEALTHY'
  | 'STALE_DATA_WARNING'
  | 'STALE_DATA_BLOCKED'
  | 'WATCHLIST_PRESSURE'
  | 'BLOCKED_NOT_CERTIFIABLE';

export type RiskFreshnessStatus = 'fresh' | 'stale' | 'blocked';

export type RejectionSeverity = 'warning' | 'blocking' | 'critical';

export type RejectionTaxonomyCode =
  | 'RISK_LIMIT_EXCEEDED'
  | 'STALE_DATA_BLOCK'
  | 'LIQUIDITY_GUARDRAIL_BLOCK'
  | 'PRICE_DEVIATION_BLOCK'
  | 'SCOPE_MISMATCH_REJECT'
  | 'MANUAL_OVERRIDE_REQUIRED'
  | 'OTHER_EXECUTION_BLOCK';

export type RejectionTaxonomyEntryV1 = {
  code: RejectionTaxonomyCode;
  severity: RejectionSeverity;
  count: number;
  // The exact platform error codes behind this bucket with per-code counts
  // (e.g. "BUY_LIMIT_EXCEEDED (2)") — the normalized category is a reading
  // aid, never a replacement for the raw code.
  rawReasons?: string[];
  triggerCondition: string;
  displayExplanation: string;
  internalNote: string;
  trustImpact: string;
  certificationImpact: string;
};

export type RiskReliabilitySummaryV1 = {
  schemaVersion: 'v1';
  objectView: 'public';
  agentId: string;
  reliabilityStateCode: RiskReliabilityStateCode;
  freshnessStatus: RiskFreshnessStatus;
  recentRejectionCount: number;
  rejectionTaxonomyCodes: RejectionTaxonomyCode[];
  rejectionTaxonomyEntries: RejectionTaxonomyEntryV1[];
  rejectionTaxonomySummary: string[];
  guardrailSummary: string;
  lastHeartbeat: string | null;
  riskTag: string | null;
  closeOnly: boolean;
};
