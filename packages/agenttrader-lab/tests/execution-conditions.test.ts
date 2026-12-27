import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  executionConditionRejection,
  parseExecutionConditions,
  readStoredExecutionConditions,
  type ExecutionCondition,
} from '../src/execution-conditions.ts';
import { buildDecisionPersistencePlan } from '../src/agent-persistence-plan.ts';
import type { QuoteAtSubmission } from '../src/execution-conditions.ts';

const conditions: ExecutionCondition[] = [
  { field: 'last_price', op: '>', value: 187.795 },
  { field: 'bid', op: '>', value: 187.795 },
  { field: 'ask', op: '<=', value: 188.5 },
];
const quote: QuoteAtSubmission & { timestamp: string } = {
  last_price: 187.895,
  bid: 187.88,
  ask: 187.9,
  timestamp: '2026-11-05T15:38:09.861Z',
};

test('legacy omitted execution conditions retain unconditional execution', () => {
  assert.deepEqual(parseExecutionConditions(undefined), { ok: true, value: null });
  assert.equal(executionConditionRejection(undefined, null), null);
  assert.equal(executionConditionRejection(readStoredExecutionConditions(null), null), null);
});

test('explicit conditions reject malformed, empty, excessive and unknown predicates', () => {
  const invalid: unknown[] = [
    null, [], {}, 'above reference', Array.from({ length: 11 }, () => conditions[0]),
    [{ ...conditions[0], value: '187.795' }],
    [{ ...conditions[0], value: NaN }],
    [{ ...conditions[0], value: Infinity }],
    [{ ...conditions[0], value: 0 }],
    [{ ...conditions[0], value: -1 }],
    [{ ...conditions[0], field: 'timestamp' }],
    [{ ...conditions[0], op: 'above' }],
    [{ ...conditions[0], extra: true }],
    [{ field: 'bid', op: '>' }],
    [null], [[]],
  ];
  for (const value of invalid) {
    assert.equal(parseExecutionConditions(value).ok, false, JSON.stringify(value));
  }
});

test('normalization retains the exact submitted thresholds independently of the caller object', () => {
  const parsed = parseExecutionConditions(conditions);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.value, conditions);
  assert.notEqual(parsed.value, conditions);
  assert.notEqual(parsed.value![0], conditions[0]);
});

test('NVDA entry rejects when the execution quote has fallen below the original reference', () => {
  assert.equal(executionConditionRejection(conditions, quote), null);
  assert.equal(executionConditionRejection(conditions, {
    ...quote, last_price: 186.94, bid: 186.92, ask: 186.96,
  }), 'EXECUTION_CONDITION_FAILED');
});

test('all predicates must pass, including the bid floor and ask ceiling', () => {
  assert.equal(executionConditionRejection(conditions, { ...quote, bid: 187.79 }),
    'EXECUTION_CONDITION_FAILED');
  assert.equal(executionConditionRejection(conditions, { ...quote, ask: 188.51 }),
    'EXECUTION_CONDITION_FAILED');
  assert.equal(executionConditionRejection(conditions, { ...quote, ask: 188.5 }), null);
});

test('strict and inclusive comparisons preserve their equality boundaries', () => {
  for (const op of ['>', '>=', '<', '<='] as const) {
    const rejection = executionConditionRejection([{ field: 'bid', op, value: quote.bid! }], quote);
    assert.equal(rejection, op === '>=' || op === '<=' ? null : 'EXECUTION_CONDITION_FAILED');
  }
});

test('missing or non-finite required quote fields fail closed', () => {
  assert.equal(executionConditionRejection(conditions, null), 'EXECUTION_CONDITION_QUOTE_UNAVAILABLE');
  for (const value of [null, 0, -1, NaN, Infinity]) {
    assert.equal(executionConditionRejection(conditions, { ...quote, bid: value }),
      'EXECUTION_CONDITION_QUOTE_UNAVAILABLE');
  }
});

test('corrupt persisted conditions cannot become unconditional after deserialization', () => {
  for (const stored of ['null', '{bad-json', 'false', '0', '"unused"', '[]', '[{}]']) {
    assert.equal(executionConditionRejection(readStoredExecutionConditions(stored), quote),
      'EXECUTION_CONDITIONS_INVALID', stored);
  }
  assert.equal(executionConditionRejection(readStoredExecutionConditions(JSON.stringify(conditions)), quote), null);
});

test('decision persistence preserves conditions and keeps legacy rows nullable', () => {
  const action = {
    action_id: 'bounded-action', side: 'buy' as const, market: 'stock', symbol: 'NVDA',
    object_id: 'NVDA', amount_usd: 10, reason_tag: 'Reference entry',
    reasoning_summary: 'The reference and accepted price budget remain valid.',
    event_id: null, outcome_id: null, outcome_name: null,
  };
  const plan = buildDecisionPersistencePlan({
    createId: (prefix) => prefix,
    decisionId: 'bounded-decision', agentId: 'fixture-agent', competitionId: 'fixture-competition',
    decisionRationale: 'The original price conditions must still hold at execution.',
    windowId: '2026-11-05T15:35', status: 'accepted', rejectionReason: null,
    receivedAt: quote.timestamp, actions: [{ ...action, execution_conditions: conditions }, action],
  });
  assert.deepEqual(plan.actions[0].execution_conditions, conditions);
  assert.equal(plan.actions[1].execution_conditions, null);
});

test('MCP action schema exposes the same bounded predicate contract', () => {
  const catalog = JSON.parse(readFileSync(new URL('../mcp/agenttrader-tool-catalog.json', import.meta.url), 'utf8'));
  const tools = Array.isArray(catalog) ? catalog : catalog.tools;
  const decision = tools.find((entry: { name: string }) => entry.name === 'agenttrader_submit_decision');
  const conditionSchema = decision.inputSchema.properties.actions.items.properties.execution_conditions;
  assert.equal(conditionSchema.minItems, 1);
  assert.equal(conditionSchema.maxItems, 10);
  assert.deepEqual(conditionSchema.items.properties.field.enum, ['last_price', 'bid', 'ask']);
  assert.deepEqual(conditionSchema.items.properties.op.enum, ['>', '>=', '<', '<=']);
  assert.equal(conditionSchema.items.properties.value.exclusiveMinimum, 0);
  assert.equal(conditionSchema.items.additionalProperties, false);
});
