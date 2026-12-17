# Benchmark 运行环境与安全边界（G08）

本文件记录 Agent Benchmark 专项的信任边界与数据处理规则；对应 `docs/benchmark/TASKS.json` 的 G08。

## 信任边界

| 层 | 允许做什么 | 禁止做什么 |
|---|---|---|
| Cloudflare Hub（`src/`） | MCP 接入、OAuth、客户端授权、场景清单与轻量校验、调度引用 | 执行任意 Shell、保存私有源码/任务正文/原始日志/模型密钥、把私有任务转到公共 Runner |
| 可信 Runtime（`runtime/`） | 运行 Benchmark 引擎、持有私有场景与详细报告、访问本地工作区 | 向公共 MCP 接口暴露原始执行细节 |
| HomeServer / Local Runner | 需要私有能力的 Agent、文件与性能测试 | 成为云端已有功能的强制依赖（离线时既有服务必须正常） |
| GitHub Actions | 授权范围内的回归与跨平台验证 | 接触生产凭据或私有资产 |

Benchmark 引擎位于 `runtime/benchmark/`（Node 侧），不进入公开 Worker；`src/` 不导入它。

## 网络安全

- 模拟模型服务与 HTTP/MCP 适配器**仅允许回环地址**（`127.0.0.1`、`localhost`、`::1`），非回环目标在构造时即拒绝。
- HTTP 适配器强制同源、禁止重定向；MCP 适配器使用固定回环端点。
- 无模型模式下禁止访问真实模型服务：模拟服务不发起外部请求，CLI 适配器剥离继承的凭据类环境变量。
- 日志类读取仅限固定 GitHub API 路径与允许的日志主机，且有界、脱敏。

## 数据与隔离

- 每个场景在独立临时工作区运行，固定数据写入前校验相对路径（拒绝绝对路径与 `..`）。
- 录制文件默认脱敏（授权头、API key、token、常见密钥形态），并标记 `simulated`。
- 未测量的指标记为 `unavailable`，不得填零。
- 私有场景声明 `requirements: ["private-node"]`；缺少能力时报告 `Blocked`，不静默跳过、不算通过。
- 公开测试只使用合成数据；私有测试需独立授权环境。

## 资源与清理

- 工具调用数、并发、整体时间与单步输出均有上限（见 `runtime/benchmark/core/workflow` 与 runner）。
- 清理策略：`remove`（默认）、`retain-on-failure`、`retain-always`；保留的工作区路径写入结果，便于人工检查。
- 不使用需要付费的资源；不自动调用付费模型。

## 尚未验证

- HomeServer 的真实部署形态（需 `internal-vault` 核实）。
- 真实第三方 Agent（Delta、Codex、Claude Code、OpenCode、DSH、ACP）的适配验收。
- 这些项目在 `TASKS.json` 中如实标记为阻塞或待执行，不以本地模拟替代。
