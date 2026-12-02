# Runner Protocol v1

本文定义 Runner 注册、心跳、已认证 Registry 和有界资源租约的数据合同。任务派发与额度报告基于这些身份和租约，详见 [Runner Dispatch Protocol v1](RUNNER_DISPATCH.md)。

## 身份与认证

- 可信 Hub 身份验证器生成 `AuthenticatedRunner`，其中包含 Hub 签发的 `runnerId`、凭据标识符和允许的协议 scope。
- 注册和心跳请求不得提交 `runnerId`、凭据、工作区路径或任务状态。Hub 根据身份验证器提供的身份绑定报告。
- Runner 可以报告容量和能力，但不能自行授权、扩大 scope 或选择其他 Runner 身份。
- 管理员在 `/admin` 中配置 Runner；Hub 生成其身份和一次性 Bearer 凭据。D1 仅保存该凭据的 SHA-256 哈希。凭据仅返回一次，Runner 操作者必须妥善保存。
- `POST /runner/register` 和 `POST /runner/heartbeat` 需要该 Bearer 凭据。Hub 根据凭据解析身份，绝不从请求体读取身份。停用 Runner 会立即撤销其凭据。
- 配置 Runner 时需要指定允许的能力和最大并发数。注册请求可以收窄这些限制，但不能扩大限制。

## 注册

v1 注册对象只能包含以下字段：

```json
{
  "protocolVersion": "v1",
  "displayName": "Codex local",
  "capabilities": ["coding.patch", "coding.test"],
  "maxConcurrency": 2
}
```

Hub 接受 1 至 64 个互不重复的小写能力名称，格式须匹配 `[a-z][a-z0-9._-]{0,63}`。`maxConcurrency` 范围为 1 至 128。能力和最大并发数属于 Runner 的声明；Hub 在派发前必须应用自身限制和策略。Hub 保存前会对能力排序。未知字段会被拒绝，防止调用方将身份或执行状态塞入此合同。

## 心跳

v1 心跳对象同样具有固定字段：

```json
{
  "protocolVersion": "v1",
  "sequence": 42,
  "activeConcurrency": 1
}
```

每个已认证 Runner 的序号从 1 开始，并且必须严格递增。Hub 拒绝重复或较旧的序号。Registry 必须以原子方式保存最高序号，避免并发心跳请求以相同序号同时通过。`activeConcurrency` 必须介于 0 与注册的最大并发数之间。Hub 记录接收时间；Runner 的时钟不决定报告新鲜度。

心跳并发数是 Runner 报告，不构成任务执行授权。它不声明运行中的任务、是否产生副作用或工作是否完成。Hub 自有的容量声明以租约存储为准；Runtime 仍是执行状态的权威来源。

## 容量与失败语义

Hub 会生成 `RunnerCapacity` 快照，其中包括 Hub 签发的身份、已注册能力与最大并发数、最近一次已接受的报告，以及 Hub 生成的 `observedAt` 和 `expiresAt` 时间戳。当前心跳有效期为 60 秒。首次接受心跳前，这些时间戳为 null，可用状态为 `unknown`。

- `available`：心跳仍有效，且报告的并发数低于最大并发数。
- `busy`：心跳仍有效，且报告的并发数达到最大并发数。
- `unknown`：尚未收到心跳，或心跳已过期。仅网络中断不能证明 Runner 已停止。
- `unavailable`：Hub 已停用或撤销该 Runner。

`unknown` 和 `unavailable` 状态的 Runner 不会接收新派发。心跳丢失不授权 Hub 重放或迁移任务。恢复策略在迁移任务前必须检查 Runtime 记录和副作用是否明确。

## 租约

Registry 提供 Hub 自有租约存储，供派发合同使用。租约仅表示有限容量声明，不是 Runtime 任务记录，也不包含任务状态或完成结果。

- 租约 TTL 限于 60 至 900 秒。获取租约是一次条件插入，同时检查 Runner 已启用、已注册、心跳有效且未达到并发上限。
- 幂等键在释放或过期后仍保持唯一。使用相同 Runner 和资源重试尚有效的键时，返回现有租约。若请求变化、租约已释放或已过期，则发生冲突；幂等键不可回收。
- 续租要求租约和 Runner 均仍有效。释放操作具备幂等性。过期租约不再占用容量，但会作为幂等 tombstone 保留。
- 停用 Runner 会撤销凭据并释放其有效 Hub 租约。心跳丢失不会触发任务重试或重新分配。

## 错误合同

`src/control/runner-protocol.ts` 中的纯校验器会返回稳定错误码：`invalid_payload_shape`、`unsupported_protocol_version`、`invalid_display_name`、`invalid_capability`、`invalid_capacity`、`invalid_heartbeat_sequence` 或 `stale_heartbeat`。HTTP 端点会把这些错误映射为协议错误响应，不返回凭据或内部异常详情。

## 派发合同

资源选择、额度、队列、offer 握手、取消和 Runtime 对账规则见 [Runner Dispatch Protocol v1](RUNNER_DISPATCH.md)。Runtime 仍是执行状态和不确定副作用的权威来源。
