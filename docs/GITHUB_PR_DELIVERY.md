# 可信 GitHub PR 交付

可选交付服务会在 Coding Runtime 任务完成后创建仅供审查的 GitHub Pull Request。它不会合并、部署、绕过 Action Worker 治理，也不会向 Claude 提供 GitHub 凭据。

## 端点

在本机可信 Runtime 调用 `POST /runtime/v1/tasks/deliver`，每次提供新的 GitHub 用户 Bearer Token，并在 JSON 中仅提交一个 `taskRef`。

只有配置了 Runtime 本地现有变量 `MCP_RUNTIME_ACTORS_JSON` 时才启用该端点。Runner 凭据不能授权交付。

1. Runtime 读取加密的 SQLite journal。任务必须已完成并获 Hub 确认，具有已核验的原始 GitHub 数字操作者 ID，且仓库仍在工作区允许列表中。
2. 交付用户通过 GitHub `/user` 重新认证，必须匹配原始操作者和明确的允许列表。GitHub 还必须确认有推送权限、仓库未归档且默认分支为 `main`。
3. Runtime 核验规范 GitHub 源、Git common directory、`agent/task-*` 分支和原始源 SHA。只收集未暂存的修改/删除文件以及新的普通 UTF-8 文本文件（最多 40 个文件，每个不超过 256 KiB，总计不超过 1 MiB）。
4. 重命名、已暂存更改、符号链接、二进制文件、凭据文件，以及 GitHub workflow/action 目录中的更改均会被拒绝；不会重置或删除任何 worktree。
5. Runtime 确认远端 `main` 未变化，然后通过 GitHub Git Data API 创建 blobs、tree、以原始 SHA 为唯一父提交的 commit，以及新的 `refs/heads/agent/task-*`。不会更新或强推现有分支。
6. Runtime 针对 `main` 创建 PR，并仅返回 `review_pending`、PR 编号和 URL。后续审查、CI、合并和发布由 Action Worker PR Governance 控制。
7. 确定性的任务分支、PR 正文标记和已核验的 Git commit/tree/parent 支持响应丢失后的恢复。分支或 PR 状态冲突时会安全失败。

## 返回数据

响应包含 `taskRef`、`status=review_pending`、`pullRequest`、`url` 和 `replayed`。不包含任务提示词、访问 Token、源代码或执行器结果。

## 安全与剩余验证

调用方每次交付都必须明确提供新的 GitHub 用户 Token。需要 Repository Contents 写入和 Pull requests 写入权限。Token 不会存入 Runtime SQLite，也不会发送给 Claude、Runner 或 Hub。提交时仅把已核验的原始数字操作者 ID 存入加密任务 JSON；不含操作者身份的旧任务不能交付。

复用现有 `MCP_RUNTIME_ACTORS_JSON` 和 `MCP_APPROVED_WORKSPACES_JSON`；不得新增 Cloudflare/Action Worker 密钥或重命名变量。

测试使用真实本地 Git worktree，并模拟 GitHub Git Data API 响应。真实 GitHub 与 Claude 端到端执行仍需独立验证；处于 `review_pending` 的 PR **不代表门禁通过或已部署到生产环境**。
