# Runner Dispatch Protocol v1

此合同允许 Delta Runtime 向 MCP Hub 请求合适的执行资源。Hub 保存不透明的 `taskRef`、能力与资源要求、有界租约和分配握手。任务正文、执行日志、取消权、副作用记录、重试策略和最终任务状态仍由 Runtime 负责。

## 信任与载荷边界

- Runtime 使用独立的 `MCP_RUNTIME_KEY` 认证，密钥至少 32 个字符。该密钥绝不发送给 Runner。
- Runner 调用使用 Hub 签发的一次性 Bearer 凭据。Hub 从凭据推导 `runnerId`；请求体不能指定身份。
- 队列消息仅包含 `{ "dispatchId": "…" }`。队列可能重复投递；D1 状态和幂等键可避免重复消息创建多个分配。
- Hub 不接受 Runner 提交任务正文、提示词、凭据、工作区路径或完成声明。`taskRef` 是 Runtime 管理的不透明引用，不是任务载荷。
- Runtime 仍负责判断执行是否开始和副作用是否明确。Hub 不实现 Agent 循环，也不会因 Runner 断连就推定可以安全重试。

## Runtime 请求

`POST /control/dispatch` 接收幂等请求：

```json
{
  "protocolVersion": "v1",
  "idempotencyKey": "run-42-resource-attempt-1",
  "taskRef": "runtime-task-42",
  "resourceKey": "workspace:project-a",
  "requiredCapabilities": ["coding.patch", "coding.test"],
  "priority": 50,
  "quotaKey": "provider.codex",
  "leaseSeconds": 300
}
```

每次派发尝试都必须使用唯一的 `idempotencyKey`。使用相同的规范化请求重用此键时，返回现有派发；任一请求字段发生变化时，返回 `409 idempotency_conflict`。响应包含 `dispatchId` 和当前状态。`quotaKey` 可为 `null` 或省略；`leaseSeconds` 默认值为 300 秒，范围为 60 至 900 秒。优先级范围为 0 至 100。

Runtime 使用 `GET /control/dispatch?dispatchId=…` 读取派发，可用 `POST /control/dispatch/cancel` 取消，并用 `POST /control/dispatch/reconcile` 对账：

```json
{ "dispatchId": "dispatch_…", "sequence": 7, "state": "not_started" }
```

Runtime 对账序号必须严格递增。支持的状态包括 `not_started`、`running`、`side_effects_uncertain`、`completed`、`cancelled` 和 `failed`。只有 `not_started` 可以让处于 offer 或已接受状态的派发重新进入队列。如果已请求取消，`not_started` 会将派发关闭为 cancelled。`side_effects_uncertain` 会挂起派发，不重新分配。Runtime 的终态报告会关闭派发并释放租约。

## Runner 容量与额度

Runner 按 [Runner Protocol v1](RUNNER_PROTOCOL.md) 注册并发送心跳。只有在已启用、已注册、心跳有效、未达到并发上限且声明了所有必需能力时，Runner 才有资格接收派发。

当派发带有 `quotaKey` 时，Runner 必须通过 `POST /runner/quota` 报告新鲜的额度快照：

```json
{
  "protocolVersion": "v1",
  "quotaKey": "provider.codex",
  "sequence": 9,
  "remaining": 12,
  "limit": 20,
  "cooldownSeconds": 0
}
```

每个 Runner 和 quota key 的额度报告序号都必须严格递增。Hub 使用自身接收时间；报告在五分钟后过期。调度器会跳过处于冷却期、报告过期或无未预留额度的 Runner。offer 等待期间及被接受后，额度预留仍计入占用，直到新的 Runner 额度报告确认消耗。调度器优先选择预留后剩余额度最大、容量利用率最低、Runner 最近更新时间最早的实例。Runner 报告的额度经过身份认证，但不会由 Hub 独立核实其是否反映供应商的真实状态。

## Offer 握手

队列仅用于唤醒调度。队列采用至少一次投递，因此消费者会从 D1 读取权威的待派发记录，先处理高优先级项，再进行一次条件租约申领。重复消息和竞态最多只能为同一派发创建一个有效 offer。

- `GET /runner/dispatches/next` 返回该 Runner 下一个有效 offer 或待处理取消。offer 包含任务引用和要求，不包含任务正文。
- `POST /runner/dispatches/accept` 使用 `{ "dispatchId": "dispatch_…", "leaseId": "lease_…" }`，必须在 60 秒 offer 时限内接受。
- `POST /runner/dispatches/reject` 使用相同标识和稳定的 `reasonCode`。仅未接受的 offer 可被拒绝；拒绝后释放租约并重新写入 outbox。
- `POST /runner/dispatches/renew` 除标识外还接收 60 至 900 秒的 `ttlSeconds`。只有已认证且持有有效派发的 Runner 可以续租。
- Runtime 取消排队中或等待接受的派发时会将其关闭。接受后取消会变为 `cancel_requested`；Runner 会在下次轮询时发现该状态，由 Runtime 决定并报告最终执行状态。

定时 outbox 会重试尚未发送或未确认的队列唤醒消息。未接受 offer 过期后可安全地恢复为 `queued`。若已接受的租约过期，派发会变为 `held`，不会自动分配给其他 Runner。Runtime 必须先完成任务对账。

## 管理端观测

已认证的 `/admin/api/dispatch-metrics` 端点和 `/admin` 页面展示状态数量、队列深度、最早排队时长、有效租约数量和过期额度报告数量。不会包含任务引用或任务内容。

## Cloudflare 设置

部署前，在与 Worker 相同的 Cloudflare 账号中创建队列：

```sh
node scripts/with-secondary-cloudflare.mjs queues create mcp-hub-dispatch
node scripts/with-secondary-cloudflare.mjs queues create mcp-hub-dispatch-dlq
```

Worker 配置绑定队列生产端和消费者，并将持续失败的消费者消息发送到 dead-letter queue。每分钟执行的 cron 会重新发布 D1 outbox 并恢复已过期 offer；每日 cron 继续清理 OAuth 数据。

## Runtime 集成边界

此合同定义通用资源派发协议。Delta 已发布的架构将 Run 状态、取消、重试、恢复、工具派发和幂等性交由 Delta Runtime 负责。Hub 合同遵守这条边界，但 Delta 仓库当前未提供 Coding Engine 任务提交/拉取 API。启用 Coding Worker 执行前，Runtime 必须实现此合同，并提供 Runner 可访问的任务读取路径。Hub 不会自行设计 Runtime API，也不会把任务正文复制到 D1 或 Queues。

[Runtime–Runner Handoff Adapter](RUNTIME_RUNNER_INTEGRATION.md) 提供了有类型的 Runner/Runtime HTTP 客户端和 offer 交接辅助函数。该适配器不能替代缺失的可信 Runtime 任务读取 API，也不会授予共享 MCP 服务私有 Agent 执行权限。
