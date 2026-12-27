import assert from 'node:assert/strict';
import { test } from 'node:test';

{
  const {
    classifyPredictionInstrument,
    computeResolutionEvidenceHash,
    detectResolutionDispute,
    isAllowedSettlementTransition,
    normalizePredictionInstrumentMetadata,
  } = await import(
    new URL('../src/prediction-settlement-machine.ts', import.meta.url).href
  );
  const now = Date.parse('2026-07-10T12:00:00Z');

  test('prediction settlement classifies unresolved, resolvable, and voided instruments', () => {
    assert.deepEqual(
      classifyPredictionInstrument(
        { resolvesAt: '2026-08-01T00:00:00Z', resolvedOutcomeId: 'OUT_YES' },
        now
      ),
      { kind: 'unresolved' }
    );
    assert.deepEqual(
      classifyPredictionInstrument({ resolvesAt: '2026-07-01T00:00:00Z' }, now),
      { kind: 'unresolved' }
    );
    assert.deepEqual(
      classifyPredictionInstrument(
        { resolvesAt: '2026-07-01T00:00:00Z', resolvedOutcomeId: 'OUT_YES' },
        now
      ),
      { kind: 'resolvable', resolvedOutcomeId: 'OUT_YES' }
    );
    assert.deepEqual(
      classifyPredictionInstrument(
        { marketStatus: 'voided', resolvesAt: '2026-07-01T00:00:00Z', resolvedOutcomeId: 'OUT_YES' },
        now
      ),
      { kind: 'voided' }
    );
    assert.deepEqual(
      classifyPredictionInstrument(
        normalizePredictionInstrumentMetadata(
          JSON.stringify({ resolvesAt: '2026-07-01T00:00:00Z', resolvedOutcomeId: 'OUT_NO' })
        ),
        now
      ),
      { kind: 'resolvable', resolvedOutcomeId: 'OUT_NO' }
    );
    assert.deepEqual(classifyPredictionInstrument(null, now), { kind: 'unresolved' });
  });

  test('prediction settlement flags disputes only when a recorded answer changes', () => {
    assert.equal(detectResolutionDispute(null, 'OUT_YES'), false);
    assert.equal(detectResolutionDispute('OUT_YES', null), false);
    assert.equal(detectResolutionDispute('OUT_YES', 'OUT_YES'), false);
    assert.equal(detectResolutionDispute('OUT_YES', 'OUT_NO'), true);
  });

  test('prediction resolution evidence hash is canonical and content-bound', () => {
    const a = computeResolutionEvidenceHash({ event: 'fed-june', outcome: 'OUT_YES', at: 't1' });
    const b = computeResolutionEvidenceHash({ at: 't1', outcome: 'OUT_YES', event: 'fed-june' });
    const c = computeResolutionEvidenceHash({ event: 'fed-june', outcome: 'OUT_NO', at: 't1' });
    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.match(a, /^[0-9a-f]{64}$/);
  });

  test('prediction tradability gate blocks resolved, disputed, one-sided, and stale markets', async () => {
    const { evaluatePredictionTradability } = await import(
      new URL('../src/prediction-settlement-machine.ts', import.meta.url).href
    );
    const liveMetadata = {
      marketStatus: 'open',
      resolvesAt: '2026-08-01T00:00:00Z',
      outcomes: [
        { id: 'OUT_YES', name: 'Yes', price: 0.6 },
        { id: 'OUT_NO', name: 'No', price: 0.4 },
      ],
    };
    const freshQuote = now - 5 * 60 * 1000;

    assert.deepEqual(
      evaluatePredictionTradability({
        metadata: liveMetadata,
        settlementState: null,
        latestQuoteTsMs: freshQuote,
        nowMs: now,
      }),
      { tradable: true }
    );
    assert.equal(
      evaluatePredictionTradability({
        metadata: { ...liveMetadata, resolvesAt: '2026-07-01T00:00:00Z', resolvedOutcomeId: 'OUT_YES' },
        settlementState: null,
        latestQuoteTsMs: freshQuote,
        nowMs: now,
      }).tradable === false &&
        (evaluatePredictionTradability({
          metadata: { ...liveMetadata, resolvesAt: '2026-07-01T00:00:00Z', resolvedOutcomeId: 'OUT_YES' },
          settlementState: null,
          latestQuoteTsMs: freshQuote,
          nowMs: now,
        }) as { reason: string }).reason,
      'market_resolved'
    );
    assert.deepEqual(
      evaluatePredictionTradability({
        metadata: liveMetadata,
        settlementState: 'settled',
        latestQuoteTsMs: freshQuote,
        nowMs: now,
      }),
      { tradable: false, reason: 'market_resolved' }
    );
    assert.deepEqual(
      evaluatePredictionTradability({
        metadata: liveMetadata,
        settlementState: 'resolution_disputed',
        latestQuoteTsMs: freshQuote,
        nowMs: now,
      }),
      { tradable: false, reason: 'settlement_disputed' }
    );
    assert.deepEqual(
      evaluatePredictionTradability({
        metadata: { ...liveMetadata, marketStatus: 'voided' },
        settlementState: null,
        latestQuoteTsMs: freshQuote,
        nowMs: now,
      }),
      { tradable: false, reason: 'market_voided' }
    );
    assert.deepEqual(
      evaluatePredictionTradability({
        metadata: {
          ...liveMetadata,
          outcomes: [{ id: 'OUT_YES', name: 'Yes', price: 0.6 }, { id: 'OUT_NO', name: 'No' }],
        },
        settlementState: null,
        latestQuoteTsMs: freshQuote,
        nowMs: now,
      }),
      { tradable: false, reason: 'incomplete_outcome_book' }
    );
    assert.deepEqual(
      evaluatePredictionTradability({
        metadata: liveMetadata,
        settlementState: null,
        latestQuoteTsMs: now - 2 * 60 * 60 * 1000,
        nowMs: now,
      }),
      { tradable: false, reason: 'stale_quote' }
    );
    assert.deepEqual(
      evaluatePredictionTradability({
        metadata: liveMetadata,
        settlementState: null,
        latestQuoteTsMs: null,
        nowMs: now,
      }),
      { tradable: false, reason: 'stale_quote' }
    );
  });

  test('prediction settlement transitions are monotonic with a dispute escape hatch', () => {
    assert.equal(isAllowedSettlementTransition('pending_resolution', 'resolved'), true);
    assert.equal(isAllowedSettlementTransition('pending_resolution', 'voided'), true);
    assert.equal(isAllowedSettlementTransition('resolved', 'settled'), true);
    assert.equal(isAllowedSettlementTransition('resolved', 'resolution_disputed'), true);
    assert.equal(isAllowedSettlementTransition('settled', 'resolution_disputed'), true);
    assert.equal(isAllowedSettlementTransition('settled', 'resolved'), false);
    assert.equal(isAllowedSettlementTransition('voided', 'resolved'), false);
    assert.equal(isAllowedSettlementTransition('resolution_disputed', 'settled'), false);
    assert.equal(isAllowedSettlementTransition('pending_resolution', 'settled'), false);
  });
}
