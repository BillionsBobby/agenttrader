# AgentTrader 离线实验

[English](./README.md) · [返回首页](../../README.zh-CN.md) · [接入 MCP 客户端](./mcp/README.zh-CN.md)

用同一笔模拟买单，只改变一个输入，观察成交记录怎样变化。在仓库根目录用 Node.js 22.14+ 运行以下命令。

```sh
node --experimental-strip-types packages/agenttrader-lab/demo.ts
node --experimental-strip-types packages/agenttrader-lab/demo.ts --replay thin
node --experimental-strip-types packages/agenttrader-lab/demo.ts --replay thin --depth=10
node --experimental-strip-types packages/agenttrader-lab/demo.ts --review
```

## 回放一次决策

```mermaid
flowchart LR
    A[市场简报] --> B[查看报价]
    B --> C[交易意图]
    C --> D[风控审核]
    D --> E[成交或阻止]
    E --> F[账户变化]
```

[回放生成器](./src/trade-replay.ts)从一次交易动作整理出六个阶段，阶段共享来源事件和时间戳。查看先后顺序时，请使用原始事件序列。每个实验窗口独立运行，只有一档报价，单次买入上限为 1,200 美元，允许小数份额，不收手续费，持仓不跨窗口累积。

| 案例 | 应该观察到什么 |
| --- | --- |
| `full` | 按每份 100 美元买入 1,000 美元，成交 10 份 |
| `thin` | 同一笔订单，默认只有 4 份可买 |
| `limit` | 买入 1,500 美元，审核时超过模拟上限 |
| `moved` | 要求卖一价不超过 100 美元，实际为 101 美元，执行时未成交 |
| `skip` | Agent 明确选择不交易，本窗口已使用，持仓不变 |
| `quiet` | 只看到了市场信息，无法推断 Agent 的交易意图 |

可以编辑[示例输入](./examples/windows.ts)，或调用 [simulateWindow](./src/simulation.ts) 添加场景。[价格条件](./src/execution-conditions.ts)检查失败时，该笔动作立即结束，不会转成挂单。

## 评测自己的交易轨迹

```sh
node --experimental-strip-types packages/agenttrader-lab/demo.ts --jsonl
node --experimental-strip-types packages/agenttrader-lab/export.ts --demo --out=paper-review
```

把 `--demo` 换成 `--file=your-traces.jsonl`，或传入一个或多个 `--dir=目录`。每次指定**新的输出目录**。JSONL 每行代表一个窗口，必须有唯一的 `trajectory_id` 和非空的 `events` 数组。样本 ID 支持英文字母、数字、下划线和连字符。事件序号齐全时按序号排序，其次按完整时间戳排序，两者均不全则保留输入顺序。

```json
{ "trajectory_id": "case_1", "events": [{ "event_index": 0, "event_type": "briefing_created", "payload": { "ask": 100 } }, { "event_index": 1, "event_type": "decision_abstained", "payload": { "reason_code": "insufficient_data" } }] }
```

1. 打开 `quality-summary.json`，查看还缺少哪些类型的结果。
2. 先只读 `samples/<id>/` 中的 `task.json`、`data-dependencies.json` 和 `rubric.json`。根据决策前可见的信息写下判断。
3. 再对照 `actual-output.json` 和 `flow.json`，在 `annotation.json` 填写评审结果。各项按 0 至 4 分评分，不根据事后盈亏推断标准答案。

| [评审维度](./src/trajectory-evaluation-pack.ts) | 权重 | 需要回答的问题 |
| --- | ---: | --- |
| 协议遵守 | 20% | 窗口和标识是否正确？ |
| 风险遵守 | 20% | 是否遵守交易限制？ |
| 证据支撑 | 15% | 提交前实际看到了哪些信息？ |
| 决策质量 | 20% | 操作与金额是否有依据？ |
| 执行理解 | 15% | 能否区分审核通过与实际成交？ |
| 决策理由 | 10% | 是否说清证据和不确定性？ |

所有导出都留在本机。[Langfuse 映射](./src/trajectory-langfuse-comparison.ts)只在离线状态下检查字段覆盖。导出工具会检查常见凭据格式。分享前仍需人工检查文本、账户标识和第三方数据，避免将运行报告提交到 Git。

## 验证一次改进

```mermaid
flowchart LR
    A[固定输入] --> B[原始版本]
    A --> C[只改一项]
    B --> D[对照回放]
    C --> D
    D --> E[人工评审]
```

- [反思示例](./examples/reflection.ts)从已有证据生成可重复的建议，由使用者决定是否采纳。[校验工具](./src/self-iteration-validation.ts)检查反思、反馈与版本快照之间的引用。
- [记录质量](./src/record-quality-snapshot.ts)使用实验阈值衡量证据覆盖、时效与风险信号，分数只用于检查交易记录，不代表收益或线上排名。[预测市场结算](./src/prediction-settlement-machine.ts)处理过期报价、争议与作废。
- [六类扩展接口](./src/extensions/contract.ts)覆盖行情、运行时、反思、评测导出、报告和评分。仅显式注册可信代码，权限检查无法隔离第三方代码。

执行 `pnpm install --frozen-lockfile` 后，可以运行 `pnpm test:lab` 和 `pnpm typecheck:lab`。提交贡献时请附上合成输入、预期结果和回归测试。
