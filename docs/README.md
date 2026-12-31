# MCP Hub 文档索引

本文件是仓库文档的唯一入口。产品入口见 [仓库 README](../README.md)，漏洞报告见 [SECURITY.md](../SECURITY.md)，组织级治理以 [Action Worker](https://github.com/fongap-labs/action-worker/tree/main/docs) 为准。

分工原则：**实现、配置和测试是行为的事实来源**；本目录保存解释、合同与证据，不复制代码细节。文档按用途分组，每组只有一个权威文件，避免同一规则维护多份。

## 快速开始与开发

- [开发与运维指南](DEVELOPMENT.md)：本地开发、测试、基准、自托管与发布入口
- [自托管部署](SELF_HOSTED.md)：Node.js、SQLite、本地队列与 Docker Compose 合同

## 架构、协议与安全

- [项目策略](PROJECT_POLICY.md)：本仓库专属机器可读策略（AGENTS.md 补充）

- [仓库架构](REPO-ARCHITECTURE.md)：仓库职责、目录边界与中央治理接入
- [MCP 服务模块](MCP_MODULES.md)：服务注册、工具声明与路由边界
- [MCP 协议版本合同](MCP_PROTOCOL_VERSION.md)：锁定的协议版本、现代/旧版语义与测试合同
- [安全模型](SECURITY_MODEL.md)：信任边界、凭据与权限控制、明确限制

## 运行时与 Runner

- [Runner Protocol](RUNNER_PROTOCOL.md)：Runner 注册与租约协议
- [Runner Dispatch](RUNNER_DISPATCH.md)：任务引用派发、额度、接受/拒绝、取消与对账
- [Runtime Runner 集成](RUNTIME_RUNNER_INTEGRATION.md)：Hub 与可信运行时的集成边界
- [Runner 与 Runtime 职责审计](RUNNER_RUNTIME_AUDIT.md)：两者的职责划分审计
- [授权任务接入](AUTHORIZED_TASK_INTAKE.md)：可信任务入口与授权边界
- [GitHub PR 交付](GITHUB_PR_DELIVERY.md)：受信任 Runtime 的 PR 交付流程
- [本地编码 Runner](LOCAL_CODING_RUNNER.md)：本地开发 Runner 配置

## 运维、部署与发布

- [中央部署](CENTRAL_DEPLOY.md)：Action Worker 受控部署合同与前置检查
- [发布与回滚](RELEASE_ROLLBACK.md)：渠道、版本号与回滚流程

## 迁移记录（历史）

以下文档保留历史迁移状态，包含当时有效的旧配置说明；当前操作以中央部署文档为准。

- [MCP Hub 迁移](history/MCP_HUB_MIGRATION.md)：服务、域名与数据迁移步骤
- [运维迁移与验收](history/OPERATIONS_MIGRATION_ACCEPTANCE.md)：旧部署版本的迁移检查与验收记录
- [TypeScript 迁移](history/TYPESCRIPT_MIGRATION.md)：运行时语言迁移说明

## 基准与测试数据

- [S00 性能基线](baselines/S00_BASELINE.md)：固定环境的参考数值
- [Agent Benchmark 台账](benchmark/TASKS.json)：G01–G11 任务、证据与阻塞
- [Benchmark 上游审计](benchmark/UPSTREAM_AUDIT.md)：复用的开源项目与许可证
- [Benchmark 安全边界](benchmark/SECURITY_BOUNDARIES.md)：执行环境的信任边界
- [Benchmark 中央集成](benchmark/ACTION_WORKER_INTEGRATION.md)：CI 档案与报告合同

## 重构台账（机器生成）

以下文件由脚本从 `progress.json` 生成，不手工编辑：

- [重构进度总览](REFACTOR_PROGRESS.md)：由 `scripts/render-refactor-progress.mjs` 生成
- [机器可读台账](refactor/progress.json)：唯一权威任务数据源
- [验收审计](refactor/ACCEPTANCE_AUDIT.md)：由 `scripts/audit-refactor-progress.mjs --write` 生成
- [安全验收清单](refactor/SECURITY_ACCEPTANCE.md)：安全验收证据

## 文档约定

- 新增、移动或删除文档时必须同步本索引；`tests/docs-links.test.js` 会校验所有相对链接可解析且 `docs/` 下的 Markdown 均已登记。
- 维护文档使用简体中文；接口、注释和日志使用英文。
- 不复制实现细节或生成文件内容，只链接权威来源。
