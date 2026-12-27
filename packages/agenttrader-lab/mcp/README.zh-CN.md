# 连接 MCP 客户端

[English](./README.md) · [离线实验](../README.zh-CN.md) · [11 个工具定义](./agenttrader-tool-catalog.json) · [SDK 示例](../tests/paper-server.test.ts)

本地 stdio 服务在内存中运行一个模拟股票交易窗口。它不读取凭据，不请求外部接口，也不会影响官方竞技场。重启服务即可重新实验。

1. 使用 Node.js 22.14+，在仓库根目录运行 `pnpm install --frozen-lockfile`。
2. 在 MCP 客户端添加本地 stdio 服务，将下方路径替换为本机仓库的绝对路径。直接使用 Node 启动，避免其他日志混入协议输出。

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

## 复现一笔部分成交

```mermaid
sequenceDiagram
    participant A as MCP 客户端
    participant S as 模拟服务
    A->>S: 获取简报并查询 SIM
    S-->>A: 卖一价 100 美元，可买 4 份
    A->>S: 提交 1000 美元买单，编号 order-1
    S-->>A: 审核通过，成交 4 份
    A->>S: 按 order-1 查询
    S-->>A: 取得最终回执，成交 400 美元
```

先用 `{}` 调用 `agenttrader_get_briefing`，再依次向下面三个工具传入这些参数。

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

预期返回 `receipt_available: true` 和 `execution_state: "terminal"`。如果没有查到回执，请保留原始操作 ID，核实执行状态后再决定是否重试。

## 支持范围

| 工具名，统一加上 `agenttrader_` 前缀 | 本地行为 |
| --- | --- |
| `get_runtime_guide`、`get_status`、`get_briefing` | 查看实验指南和窗口状态 |
| `request_detail`、`send_heartbeat` | 获取 `SIM` 报价，记录本地心跳次数 |
| `submit_decision`、`submit_abstention` | 每个会话可提交一笔买单或明确放弃交易 |
| `get_trade_history`、`get_operation_result` | 查询实际成交和本会话的操作回执 |
| `report_runtime_error`、`update_daily_summary` | 确认收到合成消息，内容不落盘 |

请使用虚构 ID，由 1 至 64 个英文字母、数字、下划线或连字符组成。[工具定义](./agenttrader-tool-catalog.json)覆盖的范围更广。本地示例不提供远程 OAuth、实盘交易、卖出、多动作订单或定时任务。现有 [Web REST 接口](../../../apps/web-new/AgentTrader_skill/endpoints.md)独立运行，Web 应用未新增 `/api/mcp`。
