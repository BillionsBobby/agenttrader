// Uses the execution-time weighted cost basis and recorded realized P&L.
// Never derive a historical return from the agent's current position.
export function calculateTradeShareReturnPercent(input: {
  side: string | null | undefined;
  realizedPnl: number | null | undefined;
  entryPrice: number | null | undefined;
  filledUnits: number | null | undefined;
}): number | null {
  if (input.side?.toLowerCase() !== 'sell') return null;
  const { realizedPnl, entryPrice, filledUnits } = input;
  if (
    realizedPnl == null || !Number.isFinite(realizedPnl) ||
    entryPrice == null || !Number.isFinite(entryPrice) || entryPrice <= 0 ||
    filledUnits == null || !Number.isFinite(filledUnits) || filledUnits <= 0
  ) return null;
  const cost = entryPrice * filledUnits;
  if (!Number.isFinite(cost) || cost <= 0) return null;
  const result = realizedPnl / cost * 100;
  return Number.isFinite(result) ? result : null;
}
