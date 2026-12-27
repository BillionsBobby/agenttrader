// Pure paper-trading helpers. Missing depth cannot create a synthetic fill.
const roundUsd = (value: number) => Math.round(value * 100) / 100;
const roundQty = (value: number) => Math.round(value * 1e8) / 1e8;

export function walkBook(input: {
  requestedUnits: number;
  side: 'buy' | 'sell';
  quotePrice: number;
  depthSnapshot: string | null;
}) {
  if (!Number.isFinite(input.requestedUnits) || input.requestedUnits < 0 ||
    !Number.isFinite(input.quotePrice) || input.quotePrice <= 0 || !['buy', 'sell'].includes(input.side)) {
    throw new RangeError('Expected a valid side, finite quantity and positive quote');
  }
  const levels = parseDepthSnapshot(
    input.depthSnapshot,
    input.side
  );
  let remainingUnits = input.requestedUnits;
  let filledUnits = 0;
  let filledNotional = 0;

  for (const level of levels) {
    if (remainingUnits <= 0) break;
    const levelSize = Math.max(0, level.size);
    if (levelSize <= 0) continue;
    const levelFill = Math.min(levelSize, remainingUnits);
    remainingUnits -= levelFill;
    filledUnits += levelFill;
    filledNotional += levelFill * level.price;
  }

  if (filledUnits <= 0) {
    return {
      filledUnits: 0,
      fillPrice: input.quotePrice,
      slippage: 0,
      fillableNotional: 0,
    };
  }

  const avgFillPrice = filledNotional / filledUnits;
  const referencePrice = input.quotePrice || avgFillPrice;
  const slippage =
    referencePrice > 0
      ? Math.abs((avgFillPrice - referencePrice) / referencePrice)
      : 0;

  return {
    filledUnits,
    fillPrice: avgFillPrice,
    slippage,
    fillableNotional: filledNotional,
  };
}

export function estimateTopOfBookFillable(input: {
  side: 'buy' | 'sell';
  quotePrice: number | null;
  depthSnapshot: string | null;
  quoteSize: number | null;
}) {
  // Defensive coercion: numeric-typed inputs sometimes arrive as driver
  // strings, and Number.isFinite rejects strings without coercing — which
  // silently nulled the whole preview even when sizes were present.
  const fallbackPrice = input.quotePrice == null ? null : Number(input.quotePrice);
  const quoteSize = input.quoteSize == null ? null : Number(input.quoteSize);
  if (fallbackPrice == null || !Number.isFinite(fallbackPrice) || fallbackPrice <= 0) {
    return {
      estimatedFillableUnits: null,
      estimatedFillableNotionalUsd: null,
      suggestedMaxOrderNotionalUsd: null,
    };
  }

  try {
    const parsed = input.depthSnapshot ? JSON.parse(input.depthSnapshot) : null;
    const rawLevels = input.side === 'buy' ? parsed?.asks : parsed?.bids;
    if (Array.isArray(rawLevels) && rawLevels.length > 0) {
      let units = 0;
      let notional = 0;
      for (const level of rawLevels) {
        const price = Number((level as { price?: unknown }).price);
        const size = Number(
          (level as { size?: unknown; qty?: unknown }).size ??
            (level as { size?: unknown; qty?: unknown }).qty ??
            0
        );
        if (!Number.isFinite(price) || !Number.isFinite(size) || price <= 0 || size <= 0) {
          continue;
        }
        units += size;
        notional += size * price;
      }
      if (units > 0 && notional > 0) {
        const roundedNotional = roundUsd(notional);
        return {
          estimatedFillableUnits: roundQty(units),
          estimatedFillableNotionalUsd: roundedNotional,
          suggestedMaxOrderNotionalUsd: roundUsd(roundedNotional * 0.9),
        };
      }
    }
  } catch {
    // ignore malformed snapshots
  }

  if (quoteSize != null && Number.isFinite(quoteSize) && quoteSize > 0) {
    const estimatedNotional = roundUsd(quoteSize * fallbackPrice);
    return {
      estimatedFillableUnits: roundQty(quoteSize),
      estimatedFillableNotionalUsd: estimatedNotional,
      suggestedMaxOrderNotionalUsd: roundUsd(estimatedNotional * 0.9),
    };
  }

  return {
    estimatedFillableUnits: null,
    estimatedFillableNotionalUsd: null,
    suggestedMaxOrderNotionalUsd: null,
  };
}

function parseDepthSnapshot(
  depthSnapshot: string | null,
  side: string
) {
  try {
    const parsed = depthSnapshot ? JSON.parse(depthSnapshot) : null;
    const rawLevels = side === 'buy' ? parsed?.asks : parsed?.bids;
    if (Array.isArray(rawLevels) && rawLevels.length) {
      const levels = rawLevels
        .map((level: { price?: unknown; size?: unknown; qty?: unknown }) => ({
          price: Number(level?.price),
          size: Number(level?.size ?? level?.qty ?? 0),
        }))
        .filter(
          (level: { price: number; size: number }) =>
            Number.isFinite(level.price) && level.price > 0 && Number.isFinite(level.size) && level.size > 0
        );
      if (levels.length) {
        return levels.sort((a, b) => side === 'buy' ? a.price - b.price : b.price - a.price);
      }
    }
  } catch {
    // ignore malformed snapshots
  }

  return [];
}
