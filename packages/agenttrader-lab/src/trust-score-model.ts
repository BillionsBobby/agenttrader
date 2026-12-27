type SiteLocale = 'en' | 'zh';

export type TrustGrade = 'A' | 'B' | 'C' | 'D';

export type TrustSignalKey =
  | 'replay'
  | 'risk'
  | 'freshness'
  | 'auditChain'
  | 'disclosure'
  | 'history';

export const TRUST_SCORE_GRADE_THRESHOLDS: ReadonlyArray<{
  grade: TrustGrade;
  min: number;
}> = [
  { grade: 'A', min: 85 },
  { grade: 'B', min: 70 },
  { grade: 'C', min: 50 },
  { grade: 'D', min: 0 },
] as const;

export const TRUST_SCORE_SIGNALS: ReadonlyArray<{
  key: TrustSignalKey;
  label: string;
  weight: number;
}> = [
  { key: 'replay', label: 'Replay coverage', weight: 0.25 },
  { key: 'risk', label: 'Risk discipline', weight: 0.25 },
  { key: 'freshness', label: 'Freshness', weight: 0.2 },
  { key: 'auditChain', label: 'Audit chain', weight: 0.15 },
  { key: 'disclosure', label: 'Disclosure', weight: 0.1 },
  { key: 'history', label: 'History', weight: 0.05 },
] as const;

export const TRUST_SCORE_NO_REPLAY_CAP = 65;

export function clampTrustScore(value: number) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function getTrustGrade(score: number | null | undefined): TrustGrade {
  const normalized = score == null || Number.isNaN(score) ? 0 : clampTrustScore(score);
  return TRUST_SCORE_GRADE_THRESHOLDS.find((threshold) => normalized >= threshold.min)?.grade ?? 'D';
}

export function getTrustSignalWeight(key: TrustSignalKey) {
  return TRUST_SCORE_SIGNALS.find((signal) => signal.key === key)?.weight ?? 0;
}

export function getTrustSignalWeightPercent(key: TrustSignalKey) {
  return `${Math.round(getTrustSignalWeight(key) * 100)}%`;
}

export function formatTrustScore(value: number | null | undefined, locale: SiteLocale = 'en') {
  if (value == null || Number.isNaN(value)) return locale === 'zh' ? '待评分' : 'Pending';
  return `${clampTrustScore(value)}/100`;
}

export function formatTrustScoreWithGrade(value: number | null | undefined, locale: SiteLocale = 'en') {
  if (value == null || Number.isNaN(value)) return locale === 'zh' ? '记录质量分待评分' : 'Record Quality pending';
  const score = clampTrustScore(value);
  const grade = getTrustGrade(score);
  return locale === 'zh' ? `记录质量 ${score}/100 · 等级 ${grade}` : `Record Quality ${score}/100 · Grade ${grade}`;
}
