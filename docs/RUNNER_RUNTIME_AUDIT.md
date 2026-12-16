# Runner 与 Runtime 职责审计（S09-01）

本审计以 `main`（59ea5f5）的实际源码为准，核对 MCP Hub 内各执行组件的职责与信任边界，并与 2026-12-16 最终版开发指令的 P10/P18.5 要求对照。外部仓库（Delta、Action Worker、Internal Vault）不在本工作区，相关内容只记录合同关系，不做未经核实的断言。

## 组件与职责

| 组件 | 位置 | 职责 |
|---|---|---|
| Cloudflare Hub Worker | `src/` | MCP 协议接入、OAuth 与客户端授权、管理后台、Runner 注册/心跳/额度、Dispatch 创建/接受/续租/取消/对账、Queue 消费、Cron 维护、派发状态（D1） |
| Trusted Runtime | `runtime/start-trusted-runtime.ts` 及同目录模块 | 本机可信服务：加密 SQLite 任务 journal、Runtime 密钥与 Hub Runtime 客户端、GitHub PR 交付、授权任务生产、Claude Code 执行器、Git worktree 准备、仅 localhost 的 Runner 服务 |
| Coding Runner | `runtime/start-coding-runner.ts`、`runtime/runner-daemon.ts` | 独立进程：以 Runner 凭据连接 Hub，心跳/轮询/接受/续租/取消；以 Runtime 签发的 per-Runner token 连接本机 Runtime；单调序号持久化 |
| Action Worker | 外部仓库 | 工程任务的可信 CI、执行、发布与部署授权；GitHub 原生工作流 |
| Delta | 外部仓库 | 任务规划、任务正文、业务生命周期与最终完成状态 |

MCP Hub 只负责资源分配、派发、租约与资源健康；不实现通用 Agent 的思考、规划、会话管理或模型推理。

## 信任域隔离（代码证据）

- **Runtime 不得持有 Runner 的 Hub 凭据**：`runtime/start-trusted-runtime.ts:22` 在发现 `MCP_RUNNER_HUB_TOKEN` 时直接失败（`runner_hub_token_must_not_enter_runtime`）。
- **Runner 不得持有 Runtime 机密**：`runtime/start-coding-runner.ts:22-25` 拒绝 `MCP_RUNTIME_KEY`、`MCP_RUNTIME_JOURNAL_KEY_BASE64`、`MCP_CLAUDE_EXECUTABLE`（`runtime_secrets_must_not_enter_runner`）。
- **Runner 凭据独立且单向存储**：`src/control/runner-registry.ts:51-76` 只保存 `mcrn_…` token 的 SHA-256 哈希，请求时以哈希查询有效凭据；与 MCP OAuth 访问令牌互不通用。
- **Runtime 本地服务只用 per-Runner token**：`start-trusted-runtime.ts:68` 从 `MCP_RUNNER_RUNTIME_TOKEN` 建立 Runner 凭据表；Hub Runtime 客户端使用独立的 `MCP_RUNTIME_KEY`（第 41 行）。
- **任务正文不进入 Hub/Queue**：Hub 保存派发引用与状态；Runtime journal 在本地加密保存任务正文与结果（见 `docs/RUNTIME_RUNNER_INTEGRATION.md`）。
- **MCP 客户端与 Runner 入口分离**：普通 MCP OAuth 授权（`/`、`/github`、`/stats` 等 Resource）不能调用 `/runner/*` 或 `/control/dispatch*`；Runner 凭据也不能访问 MCP 工具。

## 与指令边界的对照

| 指令要求 | 现状 |
|---|---|
| Hub 负责任务资源分配、派发、租约及资源健康 | 已实现：`src/control/dispatch.ts`、`runner-registry.ts`、`/runner/*` 与 `/control/dispatch*` 路由 |
| 业务系统负责任务规划、正文与生命周期 | 由 Delta 承担；本仓库只保存必要元数据与引用 |
| 执行节点负责执行记录、结果与副作用确认 | Runtime journal 与 Runner 状态；不确定任务先对账再重放 |
| Action Worker 负责独立授权的工程任务 | 外部仓库；MCP Hub 不代理其授权 |
| 不为每类设备建立重复调度体系 | 统一 Runner Registry 与 Dispatch；Runner 类型由能力声明表达 |
| 最小权限与进程隔离 | Runner/Runtime 凭据隔离已由启动检查强制；更细的进程/容器隔离属于执行节点部署合同 |

## 发现与后续

- 未发现重复的调度器、租约系统或权限引擎。
- 空闲轮询与队列操作优化（S09-07）：Cron 每分钟维护派发，基线实测 4 条语句、0.448 ms；Runner 心跳采用自适应退避后需重新测量。
- 多节点信任域（S13）与 HomeServer 实际形态：本工作区无法核实 Server Edge/HomeServer，需在 `internal-vault` 执行；不得据此声称已完成。
- 本审计为职责与边界核对，不代表生产部署或私有节点验收已经完成。

## 证据

- `runtime/start-trusted-runtime.ts`、`runtime/start-coding-runner.ts`、`runtime/runner-daemon.ts`、`runtime/runtime-task-port.ts`
- `src/control/runner-registry.ts`、`src/control/dispatch.ts`、`src/app.ts`
- `tests/runner-daemon.test.js`、`tests/runtime-authenticated-executor.test.js`、`tests/integration.test.js`
- `docs/RUNNER_PROTOCOL.md`、`docs/RUNNER_DISPATCH.md`、`docs/RUNTIME_RUNNER_INTEGRATION.md`
