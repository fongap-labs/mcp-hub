# MCP Hub

**独立、通用、可私有化的 AI 能力枢纽与 MCP 网关**，由 [Fongap Labs](https://github.com/fongap-labs) 开发。

MCP Hub 把多个 MCP 服务、专业能力与执行资源收敛到一个入口：客户端只对接 Hub，工具发现、权限、审批、凭据、执行与 OAuth 统一管理。它既能运行在 Cloudflare Workers（D1），也能以 Node.js + SQLite 自托管，并支持完全隔离部署。

MCP Hub 是 Fongap Labs 的独立产品，**不是** GitHub 官方 MCP Server；GitHub 名称只用于说明所支持的第三方服务。

[文档索引](docs/README.md) · [安全策略](SECURITY.md) · [更新日志](CHANGELOG.md) · [MIT License](LICENSE)

## 核心能力

- **统一 MCP 入口**：`/` 与各服务独立入口共享同一套协议、授权与执行流水线。
- **协议双代并存**：现代无状态协议 `2026-07-28`，兼容 `2025-11-25`、`2025-06-18`、`2025-03-26` 握手协议。
- **唯一工具注册表**：工具声明一处定义，派生参数与输出校验、权限标识、后台展示和合同测试。
- **统一权限与审批**：覆盖租户、身份、客户端、服务、资源、工具、动作、项目与条件维度；显式拒绝优先；写操作默认关闭并逐笔人工审批。
- **凭据保险库**：AES-256-GCM 加密存储，凭据绑定租户与连接器，永不经工具导出。
- **连接器**：GitHub、远程 MCP、OpenAPI、私有 Host、Skill 服务。
- **Runner / Runtime 分离**：公共 Hub 只保存任务引用，不接触任务正文、模型上下文或 Agent 内部状态。
- **专业能力**：统计计算、合成示例技能、Skill 版本与商业权益管理。
- **独立 Benchmark**：无 Agent、无模型、无密钥即可运行；四种执行模式；版本基线与退化检测。
- **混合部署**：Cloudflare 控制平面 + HomeServer 私有执行；HomeServer 离线不影响云端既有能力。

## 架构

```text
MCP 客户端 / Agent
        │ OAuth 2.1 (PKCE) · Streamable HTTP
        ▼
┌──────────────────────────────────────────────┐
│ MCP Hub Worker（src/）                        │
│ gateway · policy · credential vault          │
│ connectors · tool registry · admin console   │
└───────────────┬──────────────────────────────┘
                │ 派发只传任务引用
                ▼
     Runner / Trusted Runtime（runtime/）
                ├── Agent Benchmark（runtime/benchmark）
                └── HomeServer / 私有节点（可选）
```

依赖方向：`Application → Core → Contracts`，`Connector → Contracts`，`Infrastructure Adapter → Contracts`。Benchmark 只依赖通用执行合同，`src/` 从不导入它，由架构测试保证。

## 服务入口

| 入口 | 说明 | 管理页 |
|---|---|---|
| `/` | 默认 MCP 入口（GitHub 模块） | `/admin/github` |
| `/github` | GitHub 独立 OAuth Resource | `/admin/github` |
| `/stats` | 云端轻量专业计算 | `/admin/stats` |
| `/synthetic` | 合成私有技能示例 | `/admin/synthetic` |
| `/admin` | Hub 管理中心（Access + TOTP） | — |

浏览器访问 `GET /` 会看到公开落地页；MCP 客户端继续使用协议入口。模块开发约定见 [MCP 服务模块](docs/MCP_MODULES.md)。

## 快速开始

需要 Node.js 26.13.1 与 npm：

```bash
npm ci
npm run dev        # 本地 Wrangler 开发服务器
npm test           # 全部测试（内置 SQLite 与类型剥离）
npm run validate   # 类型检查 + 全部测试，提交前必须通过
```

全部云端功能不需要 HomeServer、私有节点或模型密钥。可复现的构建与测试基线见 [开发与运维指南](docs/DEVELOPMENT.md)。

## 部署

- **生产**：只通过 Action Worker 中央流程部署，本仓库不保留独立部署工作流。见 [中央部署操作](docs/CENTRAL_DEPLOY.md)。
- **自托管**：Node.js、SQLite、本地队列与 Docker Compose。见 [自托管部署](docs/SELF_HOSTED.md)。
- **隔离部署**：禁止隐式公网连接、外部遥测与自动更新，支持离线许可和证据导出。
- **发布与回滚**：见 [发布与回滚](docs/RELEASE_ROLLBACK.md)。

## 安全

- 默认拒绝、最小权限、失败关闭；普通 MCP 授权不等于 Action Worker 的工程执行授权。
- 共享 Hub 不提供 `fongap-bot`、任务提交或权限代理工具，也不保存 GitHub App 私钥。
- `/admin`、`/admin/*`、`/authorize` 必须由 Cloudflare Access 保护；管理员会话另有 TOTP、HMAC Cookie 与 CSRF 校验。
- 上游 Token 只在调用期间于受信任内存中短暂解密；日志不记录 Header、请求体或上游错误原文。
- 漏洞报告见 [SECURITY.md](SECURITY.md)；详细控制与威胁边界见 [安全模型](docs/SECURITY_MODEL.md)。

## Agent Benchmark

独立于任何 Agent Harness 的基准测试系统，位于 `runtime/benchmark/`：版本化场景协议、direct / scripted / controlled / native 四种模式、故障注入、独立验证器、Pass@k 与 Pass^k、版本基线和退化判定。任务与证据见 [Benchmark 台账](docs/benchmark/TASKS.json)。

## 文档

完整索引见 [docs/README.md](docs/README.md)。常用入口：

- [开发与运维指南](docs/DEVELOPMENT.md)
- [MCP 协议版本合同](docs/MCP_PROTOCOL_VERSION.md)
- [Runner 协议](docs/RUNNER_PROTOCOL.md) · [Runner 派发](docs/RUNNER_DISPATCH.md)
- [重构台账](docs/REFACTOR_PROGRESS.md)

## 治理与贡献

- `main` 受保护，只能通过 PR 合并；不直接推送，不绕过中央门禁。
- 组织级策略以 [Action Worker](https://github.com/fongap-labs/action-worker) 为准，本仓库通过标准桥接工作流接入中央治理。
- 接口、注释与日志使用英文；维护文档使用简体中文；UI 支持中英文。
- 提交前执行 `npm run validate`，并如实报告验证结果。

## License

[MIT](LICENSE) © 2026 Fongap Labs
