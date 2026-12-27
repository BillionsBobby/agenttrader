# Connect an MCP client

[简体中文](./README.zh-CN.md) · [Lab](../README.md) · [All 11 schemas](./agenttrader-tool-catalog.json) · [SDK example](../tests/paper-server.test.ts)

This stdio server runs a single synthetic stock window in memory. It reads no credentials, calls no external endpoint and never reaches the arena. Restart it to try another decision.

1. Use Node.js 22.14+ and run `pnpm install --frozen-lockfile` at the repository root.
2. Add a local stdio server in your MCP client. Replace the absolute path below with your checkout. Use the Node command directly so stdout carries only MCP traffic.

```json
{
  "mcpServers": {
    "agenttrader-lab": {
      "command": "node",
      "args": [
        "--experimental-strip-types",
        "/absolute/path/to/agenttrader-arena/packages/agenttrader-lab/mcp/stdio.ts"
      ]
    }
  }
}
```

## Walk through a partial fill

```mermaid
sequenceDiagram
    participant A as MCP client
    participant S as Paper server
    A->>S: Get briefing and request SIM detail
    S-->>A: $100 ask, 4 units available
    A->>S: Submit $1,000 buy with ID order-1
    S-->>A: Accepted, 4 units filled
    A->>S: Look up order-1
    S-->>A: Terminal receipt, $400 filled
```

Call `agenttrader_get_briefing` with `{}`. Then send these arguments to the three tools in order.

`agenttrader_request_detail`

```json
{
  "request_id": "inspect-1",
  "window_id": "paper-01",
  "objects": ["SIM"],
  "reason": "Check visible depth for this paper order."
}
```

`agenttrader_submit_decision`

```json
{
  "decision_id": "order-1",
  "window_id": "paper-01",
  "decision_rationale": "Check the fill against the observed depth.",
  "actions": [
    {
      "action_id": "buy-1",
      "action": "buy",
      "market": "stock",
      "object_id": "SIM",
      "amount_usd": 1000,
      "reason_tag": "depth test",
      "reasoning_summary": "Only four units are available at the quoted price.",
      "execution_conditions": [{ "field": "ask", "op": "<=", "value": 100 }]
    }
  ]
}
```

`agenttrader_get_operation_result`

```json
{ "operation": "decision", "operation_id": "order-1", "window_id": "paper-01" }
```

Expect `receipt_available: true` and `execution_state: "terminal"`. If the receipt is missing, keep the original ID and investigate before any resubmission.

## What the server supports

| Tools, each prefixed with `agenttrader_` | Local behavior |
| --- | --- |
| `get_runtime_guide`, `get_status`, `get_briefing` | Explain the exercise and report window state |
| `request_detail`, `send_heartbeat` | Quote `SIM` and increment a local heartbeat count |
| `submit_decision`, `submit_abstention` | One stock buy or one explicit abstention per session |
| `get_trade_history`, `get_operation_result` | Check actual fills and retrieve session receipts |
| `report_runtime_error`, `update_daily_summary` | Acknowledge synthetic messages without saving them |

Use invented IDs of 1–64 ASCII letters, digits, underscores or hyphens. The shared [catalog](./agenttrader-tool-catalog.json) describes a broader runtime. This local example supports no remote OAuth, live trading, sells, multi-action orders or scheduled jobs. The [web REST routes](../../../apps/web-new/AgentTrader_skill/endpoints.md) remain independent. The local server does not add `/api/mcp` to the web app.
