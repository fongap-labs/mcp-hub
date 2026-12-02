# Runtime–Runner 交接适配器 v1

本仓库提供**可移植且有类型的协议客户端**，不提供 Coding Engine 或自主运行的 Agent。源码：`src/control/runner-runtime-client.ts`。测试：`tests/runner-runtime-client.test.js`。

## 信任边界

- **Runtime 进程**使用 `RuntimeDispatchClient` 和 `MCP_RUNTIME_KEY`。它负责任务存储、执行、副作用 journal、幂等性和终态对账。
- **Runner 进程**使用 `RunnerDispatchClient` 和一次性 Runner 凭据。它负责注册、心跳、额度报告、轮询、接受/拒绝和续租。Runner 绝不能取得 `MCP_RUNTIME_KEY`。
- **Hub**只接触 `taskRef`、能力、资源键、dispatch 和 lease ID，不接触任务正文、提示词、工作区路径、源代码包、执行日志、凭据或执行结果。
- `RunnerTaskPort.loadAcceptedTask` 实现必须独立认证调用方，并在泄露任务内容前对照 Runtime 状态核验任务、派发、Runner 和租约。仅凭不透明 `taskRef` 不能读取任务。
- HTTP 客户端只接受 HTTPS 源站、拒绝重定向，也不会把 Bearer Token 放在 URL 或错误消息中。

## Runtime 示例

~~~ts
import { RuntimeDispatchClient } from './src/control/runner-runtime-client.ts';

const runtime = new RuntimeDispatchClient(hubOrigin, runtimeKey);
const { dispatchId } = await runtime.create({
  protocolVersion: 'v1',
  idempotencyKey: 'runtime-run-42-attempt-1',
  taskRef: 'runtime-task-42',
  resourceKey: 'workspace:project-a',
  requiredCapabilities: ['coding.patch', 'coding.test'],
  priority: 50, quotaKey: null, leaseSeconds: 300,
});

// Runtime owns its persisted journal and reconcile sequence.
// await runtime.get(dispatchId);
// await runtime.reconcile(dispatchId, 1, 'running');
// await runtime.reconcile(dispatchId, 2, 'completed');
// await runtime.cancel(dispatchId);
~~~

只有 Runtime 确认尚未开始任何副作用时，`not_started` 对账才安全。如果结果不确定，应报告 `side_effects_uncertain` 并保持挂起；不得自动重放已接受的工作。

## Runner 示例

Runner 注册并提交新鲜的心跳/额度报告后，可在独立认证的进程中使用此适配器申领 offer。适配器**不执行代码**，也不报告终态完成。

~~~ts
import { RunnerDispatchClient, claimRunnerTask } from './src/control/runner-runtime-client.ts';

const runner = new RunnerDispatchClient(hubOrigin, runnerCredential);
const handoff = await claimRunnerTask(runner, {
  // These functions belong in trusted Coding Runtime, not Hub:
  loadAcceptedTask: offer => runtimeTaskPort.claimForRunner(offer),
  cancellationRequested: offer => runtimeTaskPort.notifyCancellation(offer),
});
if (handoff.kind === 'accepted') {
  // Runtime records execution intent before side-effectful tools.
  // Runtime manages renewal, result journaling and reconciliation.
}
~~~

接受失败时不会调用 Runtime 任务解析器。offer 被接受后若读取任务失败，不会自动拒绝、重新入队或重试；Runtime 必须在恢复前检查自身的副作用 journal。取消通知必须具备幂等性。

## 集成状态与剩余依赖

Hub Registry、队列、额度、offer、接受、续租和对账已经实现并经过测试。客户端和交接适配器可针对该协议运行。

**集成状态**：本仓库现包含可选的 localhost Runtime 任务执行 HTTP 服务、与凭据绑定的 Runner 传输层和持久化 journal。实际 Delta Coding Engine / Action Worker Runner 进程及 Runtime 凭据配置仍由外部提供。共享 MCP 端点不能绕过 Action Worker 现有的私有 `agent-task-ingress` GitHub 身份限制。

未新增凭据、生产端点、部署工作流或后台服务。剩余代码任务和生产验收计划完成前不得部署。

## 持久化任务存储与恢复（Node Runtime）

可选 Node 实现在 `runtime/sqlite-task-journal.mjs`。它会创建属于可信 Coding Runtime 的独立私有 SQLite 文件，使用 AES-256-GCM 加密任务和结果 JSON，并为每个任务保存单调递增的 journal 序号。Runtime 必须从自身 Secret Manager 获取稳定的 32 字节加密密钥；若没有迁移流程就丢失或轮换密钥，已存数据将无法读取。不得把该密钥或 SQLite 数据库复制到公开 Hub。

工作流程：

1. `RuntimeTaskJournal.createTask` 在 Runtime 存储中创建加密任务内容。
2. Runtime 通过 `RuntimeDispatchClient.create` 提交不透明引用；Hub 确认返回派发 ID 后，Runtime 在本地调用 `RuntimeTaskJournal.attachDispatch` 绑定该 ID。重复提交 Hub 时必须使用相同的幂等键。
3. 可信 Runtime 端点单独认证 Runner，并以已认证的 Runner ID 调用 `createTrustedRuntimeTaskPort`。该 port 使用仅 Runtime 可用的凭据，核验派发 ID、任务引用、资源键、接受状态、Runner、租约 ID 和当前租约有效期。之后才可以解密并返回任务。
4. 启动任何有副作用的工具前，可信 Runtime 必须调用 `await journal.beginSideEffects(taskRef, runnerId, leaseId, runtimeClient)`。此步骤会再次检查租约是否有效，并先持久化执行意图。检查失败时绝不运行工具。
5. `RuntimeTaskJournal.complete` 会原子保存加密结果和终态。`flushRuntimeReconciliations` 只向 Hub 发送状态和序号，并且仅在 Hub 核验相同序号和状态转换后才在本地确认。
6. 崩溃后，`recoverAfterRestart` 会将已申领或已开始的任务标为不确定。不得自动重放。只有操作者或可信 Runtime 审计独立证明未发生副作用后，才能通过 `confirmNeverStarted` 记录哈希证据。只有 Hub 成功对账为 `not_started` 后，本地任务才可重新派发。

不会通过 Hub 发送日志、提示词、文件内容或执行结果。SQLite journal 保留少量本地事件历史，其中只存恢复证据的 SHA-256 摘要，不存证据原文。请在可信 Runtime 环境保存加密数据备份和迁移流程。

Runtime 服务侧适配器位于 `runtime/runtime-task-port.mjs`。它必须与 Runner 进程处于**不同信任边界**：Runtime 已认证的任务读取 HTTP 端点、Token 校验、journal 密钥保管和实际 Coding Engine 均属于本仓库之外。不得在不可信 Runner 中创建该 port，也不得向其提供 `MCP_RUNTIME_KEY`。仅可在单元测试中进程内连接。

### 已验证但尚未集成

`tests/runtime-task-journal.test.js` 中的自动化测试使用真实 Node SQLite，覆盖持久化、加密重开、受授权且租约绑定的任务读取、取消、中断、不确定副作用、重复抑制、Hub 对账和显式恢复确认。

此次变更提供可复用的 Node Runtime journal 与协议适配器，**不会**交付在线 Delta Coding Engine、已认证任务服务器或运行中的 Action Worker Agent，也不会改变生产部署。

## 已认证的本地 Runtime 任务服务器（Node）

可选 Node 实现在 `runtime/authenticated-task-service.mjs` 中，提供两个**仅限 localhost** 的 POST 端点。此服务不会被导入或部署到公开 Cloudflare Worker。

| 端点 | 用途 |
| --- | --- |
| `POST /runtime/v1/tasks/execute` | 接收 `dispatchId`/`taskRef`/`resourceKey`/`leaseId`，独立认证 Runner，核验 Hub 接受状态和当前租约，持久化执行意图，调用注入的 Coding Engine，将结果密封存入 Runtime SQLite，再与 Hub 对账状态 |
| `POST /runtime/v1/tasks/cancel` | 核验已认证 Runner 和 Hub 的 `cancel_requested` 状态，记录取消或副作用不确定状态，并通过 AbortSignal 通知活动执行器 |

处理器没有免认证的任务读取端点。它不会返回提示词、源代码、文件路径、执行器输出或原始内部错误。仅 Runtime 可用的 Secret 保持在服务端；Runner 获取的是单独配置、按 Runner 分配的 Runtime 凭据，与 MCP Hub 凭据相互独立。Runtime 调用方身份必须在配置时绑定可信 Runner ID，不得接受请求 JSON 提交的身份。服务拒绝绑定非回环地址。将来若使用公开 TLS 反向代理，必须单独进行认证/安全审查。

Runtime 进程示例（Coding Engine 仍是由调用方注入且经独立授权的能力）：

~~~js
import { startLoopbackRuntimeTaskService } from './runtime/authenticated-task-service.mjs';
import { RuntimeTaskJournal } from './runtime/sqlite-task-journal.mjs';
import { RuntimeDispatchClient } from './src/control/runner-runtime-client.ts';

const journal = new RuntimeTaskJournal({
  databasePath: privateRuntimeDatabasePath,
  encryptionKey: runtimeLocalKey32Bytes,
});
const hubClient = new RuntimeDispatchClient(hubHttpsOrigin, runtimeOnlyHubSecret);
const service = await startLoopbackRuntimeTaskService({
  journal,
  runtimeClient: hubClient,
  runnerCredentials: [{ runnerId: approvedRunnerId, token: separatelyProvisionedRuntimeRunnerToken }],
  executor: {
    execute: (task, { signal, taskRef, dispatchId, resourceKey }) =>
      approvedCodingEngine.execute(task, { signal, taskRef, dispatchId, resourceKey }),
  },
});
~~~

若没有真实的 executor callback，适配器会拒绝启动；它不会执行 shell、克隆仓库、签发 GitHub 凭据或自行创建权限。调用方负责授权 Coding Engine、限制工作区、隔离工具并记录副作用。Runtime 重启后必须先恢复并审查未完成任务，再接受新工作。

Runner 侧示例：

~~~js
import { createRunnerRuntimeTaskPort } from './runtime/runner-task-transport.mjs';
import { claimRunnerTask } from './src/control/runner-runtime-client.ts';

const privatePort = createRunnerRuntimeTaskPort({
  origin: 'http://127.0.0.1:PORT',
  runnerRuntimeToken: separatelyProvisionedRuntimeRunnerToken,
});
const handoff = await claimRunnerTask(hubRunnerClient, privatePort);
~~~

`claimRunnerTask` 会在调用 Runtime 前先接受 Hub 租约。任务正文和执行结果始终留在 Runtime 内。若客户端在接受后或执行期间断开，**绝不能自动再次调用 execute**：先检查持久化任务 journal 和 Hub 对账。`202 reconciliation_pending` 表示执行器已经完成且结果已持久化，并不允许重新执行。

测试 `tests/runtime-authenticated-executor.test.js` 使用注入的测试执行器、真实 localhost HTTP listener 和 SQLite journal。测试不会验证实际 Delta Coding Engine 或生产环境 GitHub 执行。Cloudflare 和 Action Worker 的凭据及部署配置均未更改。

可选的独立 Runner 和固定工具 Claude Code CLI 后端说明见[本地 Coding Runner](LOCAL_CODING_RUNNER.md)。仍需已认证的任务生产端和真实 GitHub 端到端验收；现有 Hub/Action Worker 操作者策略保持不变。
