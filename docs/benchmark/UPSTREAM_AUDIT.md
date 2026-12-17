# Agent Benchmark 上游审计（G01）

本记录对应 `docs/benchmark/TASKS.json` 的 G01。审计以本机实际源码为准，外部项目只记录官方仓库元数据与公开能力，不复制完整框架。

## 本地复用源

| 来源 | 内容 | 采纳 |
|---|---|---|
| `plugins/packages/agent-test`（已发布 `lib/` 接口） | scenario 类型与校验、MockModelEngine、OpenAI Chat / Anthropic Messages 本地模拟服务、AgentAdapter、ExecutionRunner、verifier、scoring、MetricsCollector、replay、FaultInjectionEngine、isolation、CLI | 场景协议、模拟模型、验证器、指标、故障注入与隔离概念；在 `runtime/benchmark/` 中以独立、无 Agent 依赖的方式重新组织 |

`agent-test` 的 runner 强制依赖 `RunnerAgent`；本专项解除该依赖，改为通用 `BenchmarkAdapter`。

## 外部参考

| 项目 | 许可证（官方仓库元数据） | 吸收能力 | 实际采纳 |
|---|---|---|---|
| harbor-framework/harbor | Apache-2.0 | 任务定义、隔离环境、适配器、独立验证器 | 场景 = 定义 + 隔离工作区 + 适配器执行 + 独立断言 |
| openai/codex | Apache-2.0 | 模拟模型、SSE 回放、请求验证、异常测试 | 无模型模式与脚本化响应（后续 G04） |
| UKGovernmentBEIS/inspect_ai | MIT | 任务组织、评分、沙箱、执行记录 | 分类测试集、每轮记录、环境指纹 |
| SWE-bench/SWE-bench | MIT | 真实缺陷修复、FAIL_TO_PASS / PASS_TO_PASS | regression 类别与永久回归用例（G05） |
| harbor-framework/terminal-bench-1 | Apache-2.0 | 真实终端任务、最终状态验证 | 以最终产物/状态断言，不采信自述 |
| sierra-research/tau2-bench | MIT | 多轮交互、状态验证、重复执行可靠性 | repeats、Pass@k / Pass^k 指标 |
| Anthropic《Demystifying evals for AI agents》 | 文章（无代码许可） | 结果与过程分离、Pass@k、Pass^k | 验证器只看产物；Pass@k 与 Pass^k 分开报告 |

不引入上述项目的代码或重型依赖；仅吸收设计。

## Delta 现状

- `delta` 为 `@deepseek-ai/dsh-root` 0.2.3-alpha.2 的大型 monorepo，已有 `BENCHMARK.md`、`delta-tasks.json`（schema v2 任务清单）与 `delta-baseline.json`。
- 其基线明确将未测量的指标记为 `null` 并说明原因，且提示并发环境下冷启动/工具派发方差较大。
- 本基准不替代 Delta 自身的 product-runtime 基准，而是提供跨 Agent、可重复、可比较的独立测试系统；环境指纹不一致时必须判定不可比较。

## 结论

- 复用：场景协议思想、模拟模型、验证器、指标、故障注入、隔离。
- 不复制：完整外部框架、Agent 专属 runner 依赖。
- 许可：仅吸收设计；如后续引入任何上游代码，必须在该 PR 中记录来源、版本与许可证。
