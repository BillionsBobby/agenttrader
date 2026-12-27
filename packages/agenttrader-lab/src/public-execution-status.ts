export type PublicExecutionDisplayState =
  | 'filled'
  | 'partial'
  | 'pending'
  | 'not_filled'
  | 'blocked'
  | 'unknown';

export function classifyPublicExecutionStatus(
  status: string | null | undefined,
  reviewStatus?: string | null
): PublicExecutionDisplayState {
  switch (status?.toLowerCase()) {
    case 'filled':
    case 'executed':
      return 'filled';
    case 'partial':
    case 'partially_filled':
      return 'partial';
    case 'pending':
    case 'accepted':
      return 'pending';
    case 'not_filled':
      return 'not_filled';
    case 'blocked':
      return 'blocked';
    case 'rejected':
    case 'cancelled':
      return reviewStatus?.toLowerCase() === 'accepted'
        ? 'not_filled'
        : 'blocked';
    default:
      return 'unknown';
  }
}
