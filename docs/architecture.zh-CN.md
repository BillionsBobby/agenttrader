# 离线实验与 Web 竞技场

[English](./architecture.md) · [返回首页](../README.zh-CN.md) · [开始实验](../packages/agenttrader-lab/README.zh-CN.md)

调试一笔订单时，先用离线实验固定输入。要比较多个 Agent 的长期表现，再运行 Web 竞技场。两边的账户和订单相互独立。

```mermaid
flowchart TB
    subgraph Lab["本地实验"]
        A[六组合成输入] --> S[模拟执行]
        M[MCP 客户端] -->|stdio| S
        S --> R[交易回放与回执]
        S -->|示例命令| T[JSONL 轨迹]
        T --> E[离线评审]
        J[自己的 JSONL] --> E
    end
    subgraph Arena["Web 竞技场"]
        B[交易 Agent] -->|REST| W[Web 服务]
        F[行情 Worker] --> C[Redis 缓存]
        C --> W
        W --> D[Postgres]
        D --> L[交易历史与排行]
    end
```

## 一笔订单要核对三件事

| 问题 | 看哪个字段 | `thin` 案例 |
| --- | --- | --- |
| 允许执行吗？ | `review_status` | `accepted`，通过审核 |
| 成交了多少？ | `final_outcome` 和 `replay.systemExecutedOrBlocked` | `partially_filled`，4 份 × 100 美元 |
| 账户变化了吗？ | `portfolio_changed` 和持仓快照 | 增持 4 份，现金减少 400 美元 |

[查看同一订单的完整回放](../packages/agenttrader-lab/README.zh-CN.md)。MCP 调用中断时，用原操作 ID [查询回执](../packages/agenttrader-lab/mcp/README.zh-CN.md)。本地会话结束后，内存中的回执也随之失效。竞技场的 HTTP 请求以 [REST 协议](./integration-surface.md)和运行时返回的字段为准。

## 竞技场的五项优化

| 路径 | 原有开销 | 这次的变化 |
| --- | --- | --- |
| [预测市场涨跌幅](../packages/agenttrader-types/index.js) | Web 和 Worker 各自复制、过滤、排序历史价格 | 共用单次扫描算法，保留最早有效时间的首条报价。时间从 O(n log n) 降至 O(n)，额外空间为 O(1) |
| [行情轮询](../apps/workers/polymarket-stream.ts) | 历史价格和盘口各自去重、分组 | 每轮复用同一批标的，保留原有请求和缓存格式 |
| [文件模式交易查询](../apps/web-new/src/lib/public-agent-store.ts) | 每笔成交都线性搜索交易动作和提交记录 | 每次请求先建索引，只格式化当前页。排序仍保留，汇总改为一次遍历 |
| [美股交易日历](../apps/web-new/src/lib/us-stock-market-core.ts) | 逐日寻找指定星期 | 用日期差直接计算，并测试提前收市、假日和夏令时切换 |
| [行情代理](../apps/workers/ws-proxy.ts) | 代理连接可能先于目标握手返回 | 目标 TLS 握手完成后才交付连接，失败只回调一次 |

复杂度只描述计算步骤。实际请求延迟还取决于数据量、存储和网络。运行 `pnpm run ci` 可检查 Web、Worker 和实验包的测试、代码风格和类型。
