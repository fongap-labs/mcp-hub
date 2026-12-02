# 经 GitHub 核验的本地 Runtime 任务接入

此可选接入端点仅属于可信 Node Runtime。它不会新增公开 MCP 工具、Cloudflare Worker 路由，也不能绕过 Action Worker 私有 Agent 门禁。

## 接入流程

在现有本机可信 Runtime 上调用 `POST /runtime/v1/tasks/submit`。调用方在 `Authorization: Bearer` 请求头中提供 GitHub 签发的用户 Token，并且 JSON 只能包含四个字段：`requestId`、`repository`、`sourceSha`、`prompt`。

- GitHub `GET /user` 必须返回维护者预先批准的精确数字用户 ID 和登录名。禁止接受调用方提供的操作者身份。
- GitHub `GET /repos/OWNER/REPO` 必须使用同一 Token 验证仓库身份、未归档状态、默认分支为 `main`，且 `permissions.push=true`。
- GitHub `GET /repos/OWNER/REPO/commits/main` 必须返回完全匹配的已批准 `sourceSha`。
- 仓库必须属于已配置的工作区允许列表。Runtime 负责生成 `taskRef` 和 `resourceKey`，并将能力固定为 `coding.patch`。
- 任务正文、Token、源文件和执行凭据都不会发送给 Hub 或 Runner。

## 可选的本机配置

`MCP_RUNTIME_ACTORS_JSON` 是仅供 Runtime 使用的可选 GitHub 操作者允许列表（数字 ID 和登录名），例如：

~~~json
[{"id":1001,"login":"authorized-dev"}]
~~~

未设置此变量时，端点关闭并返回 404；若变量存在但内容为空或无效，可信 Runtime 会拒绝启动。这是新的**本机 Runtime 设置**，不会重命名 Cloudflare 或 Action Worker 部署变量，也不会授予 `fongap-bot` 权限。

请直接在本机 Runtime 使用合适的 GitHub 用户 Token。Token 仅用于核验实时用户身份、仓库权限和当前 `main` SHA；Runtime 不会留存或转发给 Claude Code、Hub 或 Runner。

## 持久化重试与响应

1. 已认证任务会使用确定性的操作者与 `requestId` 引用加密保存到 Runtime SQLite。
2. Runtime 使用稳定幂等键和仅含元数据的 `coding.patch` 派发请求调用 Hub。
3. Hub 确认后，Runtime 附加 `dispatchId`，响应仅包含 `taskRef`、`dispatchId`、`status` 和 `replayed`。
4. Hub 响应丢失时，任务会保持为已准备状态。使用相同 `requestId` 和完全相同的内容重新提交：journal 会核验原始摘要，Hub 会对派发请求去重。
5. 如果复用 `requestId` 但更改内容、`main` SHA 已变化、仓库权限不足或用户未获批准，操作会安全失败。
6. 不会添加自动重试循环，也不会在提交时执行任务。

真实本地 HTTP 与 SQLite 回归测试位于 `tests/authorized-task-intake.test.js`。真实 GitHub Token、Claude Code 和 GitHub PR 端到端验收属于独立工作。

准备 Git worktree 并通过 Action Worker 现有身份和 CI 门禁交付 PR 是后续编码任务；本地接入不会绕过这些流程。

已完成且获得 Hub 确认的任务，可以由原始 GitHub 用户通过[可信 GitHub PR 交付](GITHUB_PR_DELIVERY.md)提交。提交 Token 不会持久化，且此流程不会绕过中央治理。
