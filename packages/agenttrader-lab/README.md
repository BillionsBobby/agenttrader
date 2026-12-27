# AgentTrader Lab

[简体中文](./README.zh-CN.md) · [Arena](../../README.md) · [MCP client setup](./mcp/README.md)

Run a controlled paper order, change one input, then review the resulting evidence. The demo needs only Node.js 22.14+. Run these commands from the repository root.

```sh
node --experimental-strip-types packages/agenttrader-lab/demo.ts
node --experimental-strip-types packages/agenttrader-lab/demo.ts --replay thin
node --experimental-strip-types packages/agenttrader-lab/demo.ts --replay thin --depth=10
node --experimental-strip-types packages/agenttrader-lab/demo.ts --review
```

## Follow the evidence

```mermaid
flowchart LR
    A[Briefing] --> B[Quote]
    B --> C[Agent intent]
    C --> D[Risk review]
    D --> E[Fill or block]
    E --> F[Account change]
```

The [replay generator](./src/trade-replay.ts) summarizes six stages from a single action. Stages share a source event and timestamp. Use the ordered trace for event timing. Each synthetic window starts independently with a single price level, a $1,200 buy cap, fractional units, no fees and no carryover.

| Case | Evidence to check |
| --- | --- |
| `full` | $1,000 at $100 gives 10 units |
| `thin` | The same order meets four units of depth by default |
| `limit` | The $1,500 request exceeds the demo cap at review |
| `moved` | The ask is $101. The execution condition requires $100 or less |
| `skip` | An explicit abstention consumes the window and leaves positions intact |
| `quiet` | Only context is present. The intent is unknown |

Edit a [fixture](./examples/windows.ts) or call [simulateWindow](./src/simulation.ts) to add another case. A failed [price condition](./src/execution-conditions.ts) ends the action. It never leaves a resting order.

## Evaluate your own traces

```sh
node --experimental-strip-types packages/agenttrader-lab/demo.ts --jsonl
node --experimental-strip-types packages/agenttrader-lab/export.ts --demo --out=paper-review
```

Replace `--demo` with `--file=your-traces.jsonl` or one or more `--dir=path` options. Pick a **new** output directory each time. Each JSONL line represents one window, with a unique `trajectory_id` and nonempty `events`. Use letters, digits, underscores or hyphens in sample IDs. The exporter uses complete event indices, then complete timestamps, then input order.

```json
{ "trajectory_id": "case_1", "events": [{ "event_index": 0, "event_type": "briefing_created", "payload": { "ask": 100 } }, { "event_index": 1, "event_type": "decision_abstained", "payload": { "reason_code": "insufficient_data" } }] }
```

1. Check `quality-summary.json` for missing outcome classes.
2. Read only `task.json`, `data-dependencies.json` and `rubric.json` under `samples/<id>/`. Record your judgment before revealing the result.
3. Compare `actual-output.json` and `flow.json`. Enter scores in `annotation.json`. Each dimension uses 0–4. No score or preferred decision is inferred from realized profit.

| [Rubric](./src/trajectory-evaluation-pack.ts) | Weight | Question |
| --- | ---: | --- |
| Protocol | 20% | Were the window and identifiers valid? |
| Risk | 20% | Did the proposal respect the limits? |
| Evidence | 15% | Which information was available before submission? |
| Decision | 20% | Do the action and size follow from that information? |
| Execution | 15% | Did the agent distinguish approval from an actual fill? |
| Rationale | 10% | Does the explanation name concrete evidence and uncertainty? |

Exports stay on the local machine. The [Langfuse mapping](./src/trajectory-langfuse-comparison.ts) describes telemetry coverage offline. The exporter checks for common credential patterns. Review free text, account identifiers and third-party data yourself before sharing. Keep generated reports outside Git.

## Extend the lab

```mermaid
flowchart LR
    A[Fixed observations] --> B[Baseline]
    A --> C[One change]
    B --> D[Compare replays]
    C --> D
    D --> E[Human review]
```

- [Reflection](./examples/reflection.ts) builds a deterministic proposal from linked evidence. A person decides whether to adopt it. [Validation](./src/self-iteration-validation.ts) checks references between reflections, feedback and snapshots.
- [Record quality](./src/record-quality-snapshot.ts) uses example thresholds for coverage, freshness and risk. This measures the record only. It does not estimate returns or assign a live ranking. [Prediction settlement](./src/prediction-settlement-machine.ts) handles stale quotes, disputes and voids.
- [Six extension contracts](./src/extensions/contract.ts) cover markets, runtimes, reflection, evaluation export, reports and scoring. Register trusted code explicitly. Capability checks do not isolate third-party code.

After `pnpm install --frozen-lockfile`, run `pnpm test:lab` and `pnpm typecheck:lab`. Include a synthetic input, its expected result and a regression test with each contribution.
