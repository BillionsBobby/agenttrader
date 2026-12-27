import { fixtures } from './examples/windows.ts';
import { reviewWindows } from './examples/reflection.ts';
import { simulateWindow } from './src/simulation.ts';
import { buildTrajectoryEvaluationPack } from './src/trajectory-evaluation-pack.ts';

const args = process.argv.slice(2);
const options = args.filter(arg => arg.startsWith('--depth='));
const depth = options[0];
const flags = args.filter(arg => !arg.startsWith('--depth='));
if (options.length > 1 || flags.length > (flags[0] === '--replay' ? 2 : 1)) {
  console.error('Use demo.ts [--depth=N] [--jsonl | --replay ID | --review]');
  process.exit(1);
}
if (depth && !/^--depth=\d{1,6}$/.test(depth)) {
  console.error('Use --depth=0 to --depth=999999 to change the thin book.');
  process.exit(1);
}
const inputs = fixtures().map(row => depth && row.id === 'thin'
  ? { ...row, availableUnits: Number(depth.slice(8)) } : row);
const runs = inputs.map(simulateWindow);
const pack = buildTrajectoryEvaluationPack(runs.map(r => r.trace), { generatedAt: '2026-03-02T16:00:00Z' });
const review = reviewWindows(runs);
const [flag, id] = flags;
if (flag === '--jsonl') {
  for (const { trace } of runs) console.log(JSON.stringify(trace));
} else if (flag === '--replay') {
  const idx = runs.findIndex(r => r.trace.trajectory_id === id);
  if (idx < 0) {
    console.error('Choose one of ' + runs.map(r => r.trace.trajectory_id).join(', '));
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({ ...runs[idx], evaluation: pack.samples[idx] }, null, 2));
  }
} else if (flag === '--review') {
  console.log(JSON.stringify(review, null, 2));
} else if (flag) {
  console.error('Use demo.ts [--depth=N] [--jsonl | --replay ID | --review]');
  process.exitCode = 1;
} else {
  console.log('AgentTrader  /  '+runs.length+' synthetic windows  /  no live orders\n');
  console.log('Case     Review     Units   Filled USD   Evaluation');
  for (const [i, { trace, replay, units }] of runs.entries()) {
    const state = replay?.systemChecked.status ?? '—';
    const amount = replay?.systemExecutedOrBlocked.filledAmountUsd;
    const usd = replay ? (amount ?? 0).toFixed(2) : '—';
    console.log(trace.trajectory_id.padEnd(9) + state.padEnd(11) + String(units).padEnd(8) + usd.padEnd(13) + pack.samples[i].sample_class);
  }
  if (review) console.log('\nReview suggestion  ·  ' + review.proposed_tendency.instruction);
  console.log('\nInspect a case with --replay thin, or emit the input traces with --jsonl.');
}
