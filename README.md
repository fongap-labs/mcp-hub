<div align="center">

# MCP Hub

**独立、通用、可私有化的 AI 能力枢纽与 MCP 网关，把多个 MCP 服务、专业能力与执行资源收敛为一个稳定入口**

[![License](https://img.shields.io/github/license/fongap-labs/mcp-hub?label=license&style=flat-square&labelColor=1D3F45&color=286F78)](LICENSE)
![Node.js](https://img.shields.io/badge/Node.js-26.13.1-286F78?style=flat-square&logo=node.js&logoColor=ffffff&labelColor=1D3F45)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-286F78?style=flat-square&logo=typescript&logoColor=ffffff&labelColor=1D3F45)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-286F78?style=flat-square&logo=cloudflare&logoColor=ffffff&labelColor=1D3F45)
![Self-hosted](https://img.shields.io/badge/Self--hosted-Node.js%20%2B%20SQLite-286F78?style=flat-square&labelColor=1D3F45)

[项目定位](#项目定位) · [核心能力](#核心能力) · [架构](#架构概览) · [快速开始](#快速开始) · [接入](#接入) · [文档](docs/README.md) · [安全](SECURITY.md)

</div>

## 项目定位

MCP Hub 面向个人、家庭与可信团队，是一个可自托管的能力枢纽：客户端只对接 Hub，工具发现、权限、审批、凭据、执行与 OAuth 由 Hub 统一管理。

- 可以运行在 Cloudflare Workers（D1），也可以用 Node.js + SQLite 自托管，并支持完全隔离部署。
- 支持 Cloudflare 控制平面 + HomeServer 私有执行的混合模式；HomeServer 离线不影响云端既有能力。
- **不是**公共托管服务：不提供公开注册、计费或转售。
- **不是** GitHub 官方 MCP Server：GitHub 名称只用于说明所支持的第三方服务，产品标识与图标均为 Fongap Labs 自有。

## 核心能力

| 能力 | 说明 |
| --- | --- |
| 统一 MCP 入口 | `/` 与各服务独立入口共享同一套协议、授权与执行流水线 |
| 协议双代并存 | 现代无状态协议 `2026-07-28`，兼容 `2025-11-25`、`2025-06-18`、`2025-03-26` 握手协议 |
| 唯一工具注册表 | 声明一次，派生参数/输出校验、权限标识、后台展示与合同测试 |
| 统一权限与审批 | 覆盖租户、身份、客户端、服务、资源、工具、动作、项目与条件；显式拒绝优先；写操作默认关闭并逐笔审批 |
| 凭据保险库 | AES-256-GCM 加密存储，凭据绑定租户与连接器，永不经工具导出 |
| 连接器 | GitHub、远程 MCP、OpenAPI、私有 Host、Skill 服务 |
| Runner / Runtime 分离 | 公共 Hub 只保存任务引用，不接触任务正文、模型上下文或 Agent 内部状态 |
| 专业能力 | 统计计算、合成示例技能、Skill 版本与商业权益管理 |
| 独立 Benchmark | 无 Agent、无模型、无密钥即可运行；四种执行模式；版本基线与退化检测 |
| 混合部署 | Cloudflare 免费资源起步，私有节点按需增强，不强制付费基础设施 |

## 架构概览

公共 Hub 只负责协议接入、认证、权限、审批、凭据、路由与轻量计算；任务正文、模型上下文和 Agent 执行留在可信 Runtime 或 HomeServer。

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

## 快速开始

### 前置条件

- Node.js **26.13.1**，支持 Windows、macOS 与 Linux
- npm（仓库以 `package-lock.json` 为唯一锁文件）
- 可选：Cloudflare 账户（Workers + D1）；不配置也能运行全部本地测试

### 安装与本地运行

```bash
npm ci
npm run dev        # 本地 Wrangler 开发服务器
```

本地开发所需的变量（均非真实凭据）参考 [.dev.vars.example](.dev.vars.example) 复制为 `.dev.vars`；该文件已被 Git 忽略。浏览器访问 `http://127.0.0.1:8787/` 即可看到公开落地页。

### 测试与类型检查

```bash
npm test           # 全部测试（内置 SQLite 与类型剥离）
npm run validate   # 类型检查 + 全部测试，提交前必须通过
```

云端的全部功能不需要 HomeServer、私有节点或模型密钥。可复现的构建与测试基线见[开发与运维指南](docs/DEVELOPMENT.md)。

## 接入

服务入口如下；所有 MCP 请求都需要 OAuth 2.1 授权，客户端通过标准发现流程自动完成，不需要在配置里写密钥：

| 入口 | 说明 | 管理页 |
| --- | --- | --- |
| `/` | 默认 MCP 入口（GitHub 模块） | `/admin/github` |
| `/github` | GitHub 独立 OAuth Resource | `/admin/github` |
| `/stats` | 云端轻量专业计算 | `/admin/stats` |
| `/synthetic` | 合成私有技能示例 | `/admin/synthetic` |
| `/admin` | Hub 管理中心（Access + TOTP） | — |

常见客户端配置（以客户端自身文档为准）：

```json
{
  "mcpServers": {
    "mcp-hub": {
      "type": "http",
      "url": "https://mcp.135468.xyz/"
    }
  }
}
```

浏览器直接访问 `GET /` 会看到公开落地页；MCP 客户端继续使用协议入口。模块开发约定见 [MCP 服务模块](docs/MCP_MODULES.md)。

## 运行验证

```bash
curl https://mcp.135468.xyz/health
```

`/health` 公开返回就绪状态、构建 SHA、派发是否启用与隔离模式，不包含密钥。真实部署状态以该响应和 Action Worker 执行记录为准，不能只依赖本地测试或中央 CI。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 本地开发服务器 |
| `npm test` | 全部测试 |
| `npm run check` | Worker + Runtime 两个 TypeScript 工程类型检查 |
| `npm run validate` | `check` + `test`，提交前必须通过 |
| `npm run check:deploy` | 部署配置预检（不接触生产） |
| `npm run db:migrate:local` | 本地 D1 迁移 |
| `npm run runtime:trusted` | 启动可信 Runtime |
| `npm run runtime:runner` | 启动 Coding Runner |

## 项目结构

```text
src/           Cloudflare Worker（协议、权限、凭据、连接器、管理后台）
runtime/       可信 Runtime、Runner 与 Agent Benchmark
migrations/    D1 / SQLite 迁移
tests/         单元、集成、安全与验收测试
scripts/       构建、部署与台账脚本
docs/          架构、协议、运维与基准文档
benchmarks/    固定数据集与基线脚本
```

## 安全边界

- 默认拒绝、最小权限、失败关闭；普通 MCP 授权不等于 Action Worker 的工程执行授权。
- 共享 Hub 不提供 `fongap-bot`、任务提交或权限代理工具，也不保存 GitHub App 私钥。
- `/admin`、`/admin/*`、`/authorize` 必须由 Cloudflare Access 保护；管理员会话另有 TOTP、HMAC Cookie 与 CSRF 校验。
- 上游 Token 只在调用期间于受信任内存中短暂解密；日志不记录 Header、请求体或上游错误原文。

漏洞报告见 [SECURITY.md](SECURITY.md)，详细控制与威胁边界见[安全模型](docs/SECURITY_MODEL.md)。

## 文档索引

| 内容 | 文档 |
| --- | --- |
| 全部文档入口 | [docs/README.md](docs/README.md) |
| 开发、测试与本地运行 | [DEVELOPMENT.md](docs/DEVELOPMENT.md) |
| MCP 协议版本合同 | [MCP_PROTOCOL_VERSION.md](docs/MCP_PROTOCOL_VERSION.md) |
| Runner 协议与派发 | [RUNNER_PROTOCOL.md](docs/RUNNER_PROTOCOL.md) · [RUNNER_DISPATCH.md](docs/RUNNER_DISPATCH.md) |
| 中央部署 | [CENTRAL_DEPLOY.md](docs/CENTRAL_DEPLOY.md) |
| 自托管部署 | [SELF_HOSTED.md](docs/SELF_HOSTED.md) |
| 发布与回滚 | [RELEASE_ROLLBACK.md](docs/RELEASE_ROLLBACK.md) |
| Agent Benchmark | [TASKS.json](docs/benchmark/TASKS.json) |
| 重构台账 | [REFACTOR_PROGRESS.md](docs/REFACTOR_PROGRESS.md) |
| 版本变更 | [CHANGELOG.md](CHANGELOG.md) |

## 贡献指南

- 所有变更通过 Pull Request 合并到 `main`，不直接推送，不绕过中央门禁。
- 提交前运行 `npm run validate`；涉及部署的改动再运行 `npm run check:deploy`。
- 行为或配置变更需同步更新对应规范文档；接口、注释和日志使用英文，维护文档使用简体中文。
- 组织级策略以 [Action Worker](https://github.com/fongap-labs/action-worker) 为准，本仓库通过标准桥接工作流接入中央治理，不重复维护通用流程。

## 许可证

本项目基于 [MIT 许可证](LICENSE) 发布 © 2026 Fongap Labs。
