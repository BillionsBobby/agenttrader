export type QuoteAtSubmission = { last_price: number | null; bid: number | null; ask: number | null };

export type ExecutionCondition = {
  field: 'last_price' | 'bid' | 'ask';
  op: '>' | '>=' | '<' | '<=';
  value: number;
};

const fields = new Set(['last_price', 'bid', 'ask']);
const comparisons = {
  '>': (observed: number, threshold: number) => observed > threshold,
  '>=': (observed: number, threshold: number) => observed >= threshold,
  '<': (observed: number, threshold: number) => observed < threshold,
  '<=': (observed: number, threshold: number) => observed <= threshold,
};
const operators = new Set(Object.keys(comparisons));
const conditionKeys = new Set(['field', 'op', 'value']);

export function parseExecutionConditions(value: unknown):
  | { ok: true; value: ExecutionCondition[] | null }
  | { ok: false; message: string } {
  if (value === undefined) return { ok: true, value: null };
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) {
    return { ok: false, message: 'execution_conditions must contain 1-10 predicates when supplied' };
  }
  for (const item of value) {
    if (
      !item || typeof item !== 'object' || Array.isArray(item) ||
      Object.keys(item).length !== 3 ||
      !Object.keys(item).every((key) => conditionKeys.has(key)) ||
      !fields.has(item.field) || !operators.has(item.op) ||
      typeof item.value !== 'number' || !Number.isFinite(item.value) || item.value <= 0
    ) {
      return { ok: false, message: 'execution_conditions requires field (last_price, bid, ask), op (>, >=, <, <=), and a positive finite numeric value' };
    }
  }
  return { ok: true, value: value.map((item) => ({ field: item.field, op: item.op, value: item.value })) };
}

// Persisted JSON is untrusted. Preserve corrupt data for fail-closed evaluation.
export function readStoredExecutionConditions(value: string | null | undefined): unknown {
  if (value == null) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed === null ? value : parsed;
  } catch {
    return value;
  }
}

export function executionConditionRejection(
  conditions: unknown,
  quote: QuoteAtSubmission | null
): string | null {
  if (conditions == null) return null;
  const parsed = parseExecutionConditions(conditions);
  if (!parsed.ok || !parsed.value) return 'EXECUTION_CONDITIONS_INVALID';

  for (const condition of parsed.value) {
    const raw: unknown = quote?.[condition.field];
    const observed = typeof raw === 'number' || (typeof raw === 'string' && raw.trim())
      ? Number(raw) : NaN;
    if (!Number.isFinite(observed) || observed <= 0) {
      return 'EXECUTION_CONDITION_QUOTE_UNAVAILABLE';
    }
    const passes = comparisons[condition.op](observed, condition.value);
    if (!passes) return 'EXECUTION_CONDITION_FAILED';
  }
  return null;
}
