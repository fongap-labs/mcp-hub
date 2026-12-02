# 本地 Coding Runner 与 Claude Code 执行器

此功能仅包含源码并明确选择启用。它不会部署公开 Cloudflare Worker、配置凭据或派发新任务。

## 进程隔离

启动两个独立的 Node 进程，并为它们分别配置环境：

| 可信 Runtime | Runner |
| --- | --- |
| `MCP_RUNTIME_KEY` | `MCP_RUNNER_HUB_TOKEN` |
| `MCP_RUNTIME_JOURNAL_KEY_BASE64` | `MCP_RUNNER_SEQUENCE_PATH` |
| `MCP_RUNTIME_DB_PATH` | `MCP_RUNTIME_LOCAL_ORIGIN` |
| `MCP_CLAUDE_EXECUTABLE` | `MCP_RUNNER_NAME`（可选） |
| `MCP_APPROVED_WORKSPACES_JSON` | `MCP_HUB_ORIGIN` |
| `MCP_RUNTIME_LOCAL_PORT` | `MCP_RUNNER_RUNTIME_TOKEN` |
| `MCP_RUNNER_ID`、`MCP_HUB_ORIGIN` | 无任务正文或加密密钥 |
| `MCP_RUNNER_RUNTIME_TOKEN`（验证器） | 无 `MCP_RUNTIME_KEY` 或 Claude executable |

两个进程使用独立配置、相同的 `MCP_RUNNER_RUNTIME_TOKEN` 进行本地 HTTP 身份验证。Runtime 拒绝读取 `MCP_RUNNER_HUB_TOKEN`；Runner 拒绝读取 `MCP_RUNTIME_KEY`、`MCP_RUNTIME_JOURNAL_KEY_BASE64` 和 `MCP_CLAUDE_EXECUTABLE`。Runner 不能持有 Runtime 的 GitHub、加密或 Coding Engine 凭据。

## 受控启动

1. 在隔离的本机安装 Node 22.16+ 和已批准的 Claude Code CLI。为每个允许的 `fongap-labs` 仓库配置可信的绝对基础 checkout 路径；Runtime 会在执行时创建单独的 `agent/task-*` Git worktree，并固定到已批准的 40 位十六进制源 SHA。
2. 通过各自进程的 Secret Manager 配置稳定的 32 字节 Base64 journal key，以及彼此独立的 Runtime/Runner 凭据。不要把这些值提交到 GitHub，也不要自行创建生产变量名。
3. 将 `MCP_APPROVED_WORKSPACES_JSON` 设置为明确映射仓库名与绝对 worktree 路径的对象。Runtime 使用绝对路径 `MCP_CLAUDE_EXECUTABLE`；Runner 不会看到该值。
4. 使用 `node --experimental-strip-types --experimental-sqlite runtime/start-trusted-runtime.mjs` 启动可信服务。它会将之前已申领或开始执行的工作标记为不确定状态，并在开放本机监听端口前完成 journal 对账。
5. 在独立进程中使用 `node --experimental-strip-types --experimental-sqlite runtime/start-coding-runner.mjs` 启动 Runner。将 `MCP_RUNTIME_LOCAL_ORIGIN` 指向可信本机端点。Runner 注册、发送心跳、轮询、每次接受一个任务、续租并转发取消通知。
6. Runtime 在解密任务和启动 CLI 前核验已认证的 Runner ID、Hub 租约和任务引用。结果保留在 Runtime journal 的加密状态中；Hub 仅接收状态和序号。
7. 如果 Runner 被隔离或执行结果不确定，不要自动重试。检查 Hub 与 Runtime journal。Runner 崩溃后会在 `MCP_RUNNER_SEQUENCE_PATH` 旁留下 `.lock` 文件；手动移除前先确认旧进程及任务状态。

## Claude CLI 安全

- 固定绝对 executable 和参数；任务不能提供 shell 命令、参数、CLI 二进制、仓库路径或工作区。
- 任务必须提供允许列表中的 `repository`、与当前 HEAD 完全匹配的 `sourceSha` 和 `prompt`。分支必须为 `feat/`、`fix/`、`chore/` 或 `agent/`；拒绝 `main` 和 detached HEAD。
- Claude CLI 使用 `-p`、JSON 输出、`dontAsk`、`--no-session-persistence`、`--tools Read,Glob,Grep,Edit,Write`、`--strict-mcp-config` 和显式拒绝 `mcp__*` 工具。不开启 Bash、GitHub 写入工具或权限绕过。
- 提示词通过 stdin 输入；丢弃 stderr 并限制 stdout 长度。非零退出码或超时会将可能已更改的工作保留为不确定状态，不自动重放。
- 这**不是**操作系统级沙箱。操作者仍须使用操作系统或容器安全措施隔离 worktree、工具权限和凭据。

## 剩余集成工作

可选的[经 GitHub 核验的本地任务生产端](AUTHORIZED_TASK_INTAKE.md)能够在独立核验 GitHub 用户和仓库后创建 Runtime journal 任务并派发。此处代码不提供公开任务接入、GitHub 操作者身份绕过或远程服务。[可信 GitHub PR 交付](GITHUB_PR_DELIVERY.md)可在原始授权用户重新认证后创建仅供审查的 PR。Runtime 现可从规范 GitHub HTTPS 源克隆缺失的获批公开仓库并准备隔离的功能 worktree；私有仓库需要单独配置具备读取权限的 checkout。DSH Delta Code 是 Harness 插件，并非此版本中的独立执行引擎。

自动化测试使用模拟的 Claude 子进程和 Hub HTTP 响应。发布到生产前，须在隔离工作区验证真实 Claude Code 与 GitHub 端到端执行。

## 租约隔离与关闭安全

- 每个可信 Runtime 在 Coding Engine 执行期间，会独立核验指定的 Hub Runner ID、dispatch ID、lease ID、接受状态和租约有效期；并以有界间隔重复核验，且在记录完成状态前再次核验。
- Hub 查询失败或租约过期/不匹配时，先持久化不确定状态，再触发执行器的 AbortSignal。工作不能被标记为完成，也不能自动重放。
- 对于有正在执行的任务或尚未确定接受结果的 Runner，续租失败或收到关闭信号时必须请求已认证且所有权绑定的 Runtime fence。该 fence 不依赖租约仍有效。
- Runner 执行结果未确定或无法确认 fence 时，关闭期间保留单实例锁。手动恢复前检查 Hub 派发、Runtime journal 和旧进程。空闲状态下正常关闭可以移除锁。
- Runtime 取消也会保存不确定结果并通知正在运行的执行器；Runner 与 Runtime 都不能断言被取消的 CLI 子进程没有产生副作用。
- 某些主机上的无响应子进程可能在取消后继续运行。部署前仍须验证操作系统/容器进程隔离并实际演练取消流程；此 Node 实现不能替代操作系统进程管理器。

## 自动准备 Git worktree

`runtime/git-worktree-preparer.mjs` 会在 Claude 执行前由可信 Runtime 调用。它使用 `MCP_APPROVED_WORKSPACES_JSON` 作为规范仓库名与绝对**基础 checkout**路径的允许列表（不是每个任务的 worktree 路径）。

- 它检查获批基础 checkout 并强制使用完全匹配的规范 HTTPS GitHub 源。若本机没有 checkout，只尝试从固定地址 `https://github.com/fongap-labs/<repo>.git` 进行匿名、非交互克隆。私有仓库需要操作者预先准备基础 checkout；不会引入新的 Token 来源。
- 它只获取 `main`，并核验获取到的提交与用户授权的 `sourceSha` 一致；若源已变化，则拒绝继续。
- 它会在 `<base>.worktrees/<task-hash>` 下创建独立且确定性的 `agent/task-*` 分支和同级 worktree。任务不能选择源、分支、目标目录、checkout 命令或 worktree 名称。
- 复用现有 worktree 前，会再次核验其 Git 仓库、分支、源提交和**干净状态**均未变化。不会重置、清理或覆盖脏状态或不匹配的 worktree，也不会在执行后自动删除 worktree。
- CLI 被限制在此任务专属 worktree 中，不能通过更改 cwd 操作基础 checkout。
- 这里只自动匿名克隆公开 HTTPS 源。私有源同步、经测试的 GitHub 凭据、PR 创建和中央合并门禁仍是独立工作。Git worktree 不是操作系统沙箱；可信本机仍须实施文件系统隔离和权限边界。
