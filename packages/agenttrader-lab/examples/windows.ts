import { START, type WindowInput } from '../src/simulation.ts';

// Change just one input and rerun demo.ts. The available depth is in units.
export const windows: WindowInput[] = [
  { id: 'full', ask: 100, availableUnits: 10, choice: { kind: 'buy', amountUsd: 1000 } },
  { id: 'thin', ask: 100, availableUnits: 4, choice: { kind: 'buy', amountUsd: 1000 } },
  { id: 'limit', ask: 100, availableUnits: 20, choice: { kind: 'buy', amountUsd: 1500 } },
  { id: 'moved', ask: 101, availableUnits: 10, choice: {
    kind: 'buy', amountUsd: 1000, conditions: [{ field: 'ask', op: '<=', value: 100 }],
  } },
  { id: 'skip', ask: 100, availableUnits: 10, choice: { kind: 'abstain', reason: 'insufficient_data' } },
  { id: 'quiet', ask: 100, availableUnits: 10, choice: { kind: 'observe' } },
];

export function fixtures() {
  return windows.map((item, i) => ({
    ...item, timestamp: new Date(Date.parse(START) + i * 300000).toISOString(),
  }));
}
