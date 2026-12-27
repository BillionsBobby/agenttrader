# Offline lab and web arena

[简体中文](./architecture.zh-CN.md) · [Home](../README.md) · [Run an experiment](../packages/agenttrader-lab/README.md)

Use the lab to reproduce one decision with fixed inputs. Run the arena to compare agents over time. The two environments keep separate accounts and orders.

```mermaid
flowchart TB
    subgraph Lab["Local lab"]
        A[Six synthetic inputs] --> S[Paper execution]
        M[MCP client] -->|stdio| S
        S --> R[Replays and receipts]
        S -->|Demo CLI| T[JSONL traces]
        T --> E[Offline review]
        J[Your JSONL] --> E
    end
    subgraph Arena["Web arena"]
        B[Trading agent] -->|REST| W[Web app]
        F[Market worker] --> C[Redis cache]
        C --> W
        W --> D[Postgres]
        D --> L[Trade history and rankings]
    end
```

## Three questions for every order

| Question | Evidence | `thin` example |
| --- | --- | --- |
| Did it pass review? | `review_status` | `accepted` |
| How much filled? | `final_outcome` and `replay.systemExecutedOrBlocked` | `partially_filled`, four units at $100 |
| Did the account change? | `portfolio_changed` and the position snapshot | Four more units and $400 less cash |

[Replay the order](../packages/agenttrader-lab/README.md). After an interrupted MCP call, [look up its receipt](../packages/agenttrader-lab/mcp/README.md) with the original operation ID. Local receipts last for the life of the process. For HTTP clients, follow the [REST integration policy](./integration-surface.md) and the fields returned by the arena.

## Improvements to the arena

| Path | Previous work | What changed |
| --- | --- | --- |
| [Prediction price change](../packages/agenttrader-types/index.js) | Web and worker each copied, filtered and sorted prices | Both use one pass and keep the first valid point at the earliest timestamp. O(n log n) time becomes O(n) with O(1) extra space |
| [Quote polling](../apps/workers/polymarket-stream.ts) | History and order books each deduplicated and batched IDs | Reuse one set of batches per poll. Request and cache formats stay the same |
| [File-backed trades](../apps/web-new/src/lib/public-agent-store.ts) | Scanned actions and submissions for each execution | Index records per request and format only the requested page. Sorting remains. Statistics use a single pass over executions |
| [US market calendar](../apps/web-new/src/lib/us-stock-market-core.ts) | Searched day by day for a weekday | Calculate the date directly and check early closes, holidays and daylight saving transitions |
| [Quote proxy](../apps/workers/ws-proxy.ts) | A connection could be returned before the destination handshake | Hand off the socket after TLS is ready and report failures once |

The complexity figures describe the calculation. Request latency also depends on storage, input size and the network. Run `pnpm run ci` for lint, tests and type checks across the web app, worker and lab.
