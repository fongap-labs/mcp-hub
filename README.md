<div align="center">

<img src="resources/brand/mcp-hub-logo-256x256.png" width="112" alt="MCP Hub 标志">

# MCP Hub

**面向个人、家庭与可信团队的独立、通用、可私有化 AI 能力枢纽与 MCP 网关，把多个 MCP 服务、专业能力与执行资源收敛为一个稳定入口。**

<!-- README badges: generated centrally at fongap-labs/action-worker/governance/readme-badges. Do not edit colors locally. -->
[![CI](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Ffongap-labs%2Faction-worker%2Faw-state%2Fbadges%2Fv1%2Fmcp-hub%2Fmain%2Fnotify-action-worker.yml.json)](https://github.com/fongap-labs/mcp-hub/actions/workflows/notify-action-worker.yml) [![License](https://img.shields.io/badge/License-MIT-005A9C?style=flat-square&labelColor=15171B)](LICENSE)

[快速开始](#快速开始) · [系统架构](#系统架构) · [文档导航](#文档导航) · [安全策略](SECURITY.md)

</div>

## 项目定位

MCP Hub 面向个人、家庭与可信团队，是一个可自托管的能力枢纽：客户端只对接 Hub，工具发现、权限、审批、凭据、执行与 OAuth 由 Hub 统一管理。它可以运行在 Cloudflare Workers（D1），也可以用 Node.js + SQLite 自托管并支持完全隔离部署；支持 Cloudflare 控制平面 + HomeServer 私有执行的混合模式，HomeServer 离线不影响云端既有能力，云端全部功能不依赖 HomeServer、私有节点或模型密钥。通用治理与发布规范以 [Action Worker](https://github.com/fongap-labs/action-worker) 为权威，本仓库只维护 MCP Hub 实现与权威文档。本项目**不是**公共托管服务（不提供公开注册、计费或转售），也**不是** GitHub 官方 MCP Server（GitHub 名称只用于说明所支持的第三方服务，产品标识与图标均为 Fongap Labs 自有）。

| 职责 | 原则 |
|---|---|
| 统一 MCP 入口 | `/` 与各服务独立入口共享同一套协议、授权与执行流水线；现代无状态协议 `2026-07-28` 与 `2025-11-25`、`2025-06-18`、`2025-03-26` 握手协议并存。 |
| 唯一工具注册表 | 工具声明一次，派生参数与输出校验、权限标识、后台展示与合同测试。 |
| 统一权限与审批 | 覆盖租户、身份、客户端、服务、资源、工具、动作、项目与条件；显式拒绝优先；写操作默认关闭并逐笔审批。 |
| 凭据保险库 | AES-256-GCM 加密存储；凭据绑定租户与连接器且永不经工具导出；上游 Token 只在调用期间于受信任内存中短暂解密。 |
| 服务模块与连接器 | 提供 GitHub、远程 MCP、OpenAPI、私有 Host、Skill 服务，以及统计计算、合成示例技能、Skill 版本与商业权益管理。 |
| Runner / Runtime 分离 | 公共 Hub 只保存任务引用，不接触任务正文、模型上下文或 Agent 内部状态；任务由可信 Runtime 或 HomeServer 执行。 |
| 独立 Benchmark | 无 Agent、无模型、无密钥即可运行；支持四种执行模式、版本基线与退化检测。 |
| 部署边界 | Cloudflare Workers（D1）、Node.js + SQLite 自托管与完全隔离部署；生产发布只走 Action Worker 中央部署合同。 |

## 系统架构

```mermaid
flowchart LR
    Client["MCP 客户端 / Agent<br/>OAuth 2.1（PKCE）· Streamable HTTP"]

    subgraph Hub["公共 Hub：Cloudflare Worker（D1）或 Node.js（SQLite）"]
        Gateway["协议网关与 OAuth<br/>统一 MCP 入口"]
        Control["权限与审批 · 凭据保险库<br/>连接器 · 管理后台"]
        Modules["服务模块与专业能力<br/>GitHub · 远程 MCP · OpenAPI · 统计 · Skill"]
        Dispatch["Runner 注册与任务引用派发"]
        Gateway --> Control
        Control --> Modules
        Control --> Dispatch
    end

    subgraph Trusted["可信域：Runtime / HomeServer / 私有节点"]
        Runtime["可信 Runtime 与 Runner<br/>任务正文 · 模型上下文 · Agent 执行"]
        Benchmark["Agent Benchmark"]
        Runtime --> Benchmark
    end

    Client --> Gateway
    Dispatch -->|"仅派发任务引用"| Runtime
```

详细说明见[MCP 服务模块](docs/MCP_MODULES.md)、[Runner 与 Runtime 职责审计](docs/RUNNER_RUNTIME_AUDIT.md)与[安全模型](docs/SECURITY_MODEL.md)。

## 快速开始

### 开始使用

1. 本地开发准备 Node.js **24.24.0** 与 npm（`package-lock.json` 为唯一锁文件）；复制 [.dev.vars.example](.dev.vars.example) 为 `.dev.vars`（已被 Git 忽略，示例值均非真实凭据），运行 `npm ci` 与 `npm run dev`，访问 `http://127.0.0.1:8787/` 并验证 `/health`。
2. 按客户端自身文档配置 MCP 客户端：生产入口 `https://mcp.135468.xyz/` 为默认 GitHub 模块，也可使用 `/github`、`/stats`、`/synthetic` 独立服务入口；所有 MCP 请求通过 OAuth 2.1（PKCE）发现流程授权，配置中不写密钥，详见[MCP 服务模块](docs/MCP_MODULES.md)。
3. 管理员通过受 Cloudflare Access 与会话校验保护的 `/admin` 配置服务、连接与授权；生产发布只通过 Action Worker 中央部署合同执行，并以 `https://mcp.135468.xyz/health` 验证就绪状态、构建 SHA、派发启用与隔离模式（不含密钥），详见[中央部署](docs/CENTRAL_DEPLOY.md)与[发布与回滚](docs/RELEASE_ROLLBACK.md)。

### 本地开发

```sh
npm ci
npm run validate
```

更多说明见[开发与运维指南](docs/DEVELOPMENT.md)与[发布与回滚](docs/RELEASE_ROLLBACK.md)。

## 目录结构

| 路径 | 用途 |
|---|---|
| `.github/workflows/` | 标准 Action Worker 桥接工作流 |
| `src/` | Cloudflare Worker：协议网关、权限、审批、凭据、连接器、管理后台 |
| `runtime/` | 可信 Runtime、Runner、自托管入口与 Agent Benchmark |
| `migrations/` | D1 / SQLite 迁移，按文件名顺序应用 |
| `tests/` | 单元、集成、安全与验收测试 |
| `scripts/` | 校验、部署与台账脚本 |
| `benchmarks/` | 固定数据集与基线脚本 |
| `docs/` | 架构、协议、安全、运维与基准文档 |

## 文档导航

| 分类 | 入口 |
|---|---|
| 规则与治理 | [安全策略](SECURITY.md) · [安全模型](docs/SECURITY_MODEL.md) |
| 接入与运维 | [中央部署](docs/CENTRAL_DEPLOY.md) · [自托管部署](docs/SELF_HOSTED.md) · [发布与回滚](docs/RELEASE_ROLLBACK.md) · [Runner 协议](docs/RUNNER_PROTOCOL.md) · [Runner 派发](docs/RUNNER_DISPATCH.md) |
| 架构与开发 | [开发与运维指南](docs/DEVELOPMENT.md) · [MCP 服务模块](docs/MCP_MODULES.md) · [MCP 协议版本合同](docs/MCP_PROTOCOL_VERSION.md) · [Runner 与 Runtime 职责审计](docs/RUNNER_RUNTIME_AUDIT.md) |
| 协作与变更 | [智能体指南](AGENTS.md) · [更新日志](CHANGELOG.md) · [重构台账](docs/REFACTOR_PROGRESS.md) |

完整列表见[文档索引](docs/README.md)。

## 贡献与安全

- 所有变更通过 Pull Request 合并到 `main`，不直接推送，不绕过中央门禁；提交前运行 `npm run validate`，涉及部署配置的改动再运行 `npm run check:deploy`，并如实报告验证结果；用户可见功能与缺陷修复记录到 [CHANGELOG.md](CHANGELOG.md)。
- 组织级策略以 [Action Worker](https://github.com/fongap-labs/action-worker) 为准，本仓库通过标准桥接工作流接入中央治理；接口、注释与日志使用英文，维护文档使用简体中文；开发约定见[开发与运维指南](docs/DEVELOPMENT.md)。
- 安全问题勿公开披露，使用[私密安全报告](SECURITY.md)；许可证为 [MIT](LICENSE)。
