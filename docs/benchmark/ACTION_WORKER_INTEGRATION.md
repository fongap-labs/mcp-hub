# Action Worker 集成合同（G10）

本文件记录 Benchmark 与中央治理的集成方式；对应 `docs/benchmark/TASKS.json` 的 G10。实际工作流由 Action Worker 中央仓库持有，本仓库**不新增重复 CI**。

## 原则

- 复用中央治理：PR、合并、Stable/Beta、定时与手动触发均由 Action Worker 控制。
- **初期仅报告**：Benchmark 结果不新增强制合并门禁；关键退化门禁待基线稳定后再决定。
- MCP Hub 不获得 Action Worker 机器人权限。
- 真实模型模式必须显式授权并设置预算；默认零 Token。
- 复用缓存、构建产物与有效历史结果，避免重复构建与重复测试。

## 触发与档案

CLI 提供统一档案入口：

```bash
node --experimental-strip-types runtime/benchmark/cli/bin.ts ci --profile <pr|merge|stable|beta> --out <dir>
```

| 触发 | 档案 | 场景范围 | 输出 |
|---|---|---|---|
| PR（快速无模型回归） | `pr` | core、regression | `results.json`、`junit.xml`、`report.md` |
| 合并后完整回归 | `merge` | core、regression、frontier、private | 同上 |
| Stable 发布基准 | `stable` | 全部四类 | 同上 |
| Beta 发布基准 | `beta` | 全部四类 | 同上 |
| 第三方 Agent | `merge`（定时或手动） | 按授权适配器 | 同上 |
| 真实模型 | 显式授权 | 按预算 | 同上 |

缺少私有节点能力的场景报告 `Blocked`，不静默跳过，也不算通过。

## 产物与门禁

- 产物为机器可读 JSON、JUnit XML 与 Markdown；HTML 报告可由 `report --format html` 生成。
- 退出码：0 表示本次执行的场景全部通过；1 表示存在失败；2 表示参数错误。作为报告型集成时，工作流可记录结果而不阻断合并。
- 若将来启用退化门禁，必须使用 `compare` 的独立功能/性能判定，禁止用综合得分掩盖关键功能失败。

## 未完成

真实工作流接入、缓存与产物复用、Stable/Beta 基准登记需在 Action Worker 中央仓库完成（外部阻塞）。本仓库只提供可执行的 CLI 合同与测试。
