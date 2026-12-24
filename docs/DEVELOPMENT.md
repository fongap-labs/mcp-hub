# 开发与运维指南

本文件汇总本仓库的本地开发、测试、基准、自托管与发布入口。实现与配置是行为的事实来源；本指南只导航，不复制规则。

## 环境

- Node.js 24.24.0（与 Action Worker 当前开发工具链基准一致）；自托管产品容器按 `Dockerfile` 中的 Node 镜像运行。
- 本地变量参考 `.dev.vars.example` 复制为 `.dev.vars`（已被 Git 忽略），不得写入真实生产凭据。
- 包管理器遵循 Action Worker 当前标准；`package-lock.json` 是唯一锁文件。
- 不需要 HomeServer、私有节点或任何模型密钥即可运行全部云端功能。

## 常用命令

| 命令 | 用途 |
|---|---|
| `npm run dev` | 本地 Wrangler 开发服务器 |
| `npm run check` | TypeScript 类型检查（Worker + Runtime） |
| `npm test` | 全部测试（Node 内置 SQLite 与类型剥离） |
| `npm run validate` | `check` + `test`，提交前必须通过 |
| `npm run check:deploy` | 部署配置预检（不接触生产） |
| `node scripts/release-check.mjs` | 发布就绪检查（显式版本、无自动版本脚本、中央部署） |
| `node scripts/audit-refactor-progress.mjs` | 台账一致性审计（`--write` 重新生成审计文档） |
| `node scripts/render-refactor-progress.mjs` | 从 `progress.json` 重新生成台账 Markdown |

## 目录

- `src/`：Cloudflare Worker（协议网关、OAuth、管理后台、控制平面、连接器、核心合同）。
- `runtime/`：可信 Runtime 与 Runner（Node），包括任务 journal、自托管入口与 Agent Benchmark。
- `migrations/`：D1/SQLite 迁移，按文件名顺序应用。
- `tests/`：单元、集成、安全与验收测试。
- `benchmarks/`、`docs/baselines/`：性能基线与固定数据集。
- `docs/refactor/`：机器可读台账与验收审计。

## 测试

- 全部测试使用合成数据；不访问真实上游或生产凭据。
- 私有节点场景在缺少能力时报告 `Blocked`，不得静默跳过。
- 未测量指标记为 `unavailable`，不得填零。
- 修改产品行为后必须运行 `npm run validate`。

## Agent Benchmark

- 任务清单与证据：`docs/benchmark/TASKS.json`。
- 上游审计：`docs/benchmark/UPSTREAM_AUDIT.md`；安全边界：`docs/benchmark/SECURITY_BOUNDARIES.md`；中央集成：`docs/benchmark/ACTION_WORKER_INTEGRATION.md`。
- 引擎位于 `runtime/benchmark/`（可信 Runtime 侧），默认 direct 模式：无 Agent、无 Harness、无模型、无密钥。

## 自托管

见 [SELF_HOSTED.md](SELF_HOSTED.md)：Node 入口、SQLite、本地队列与 Docker Compose（宿主机只发布回环端口）。

## 发布与回滚

见 [RELEASE_ROLLBACK.md](RELEASE_ROLLBACK.md)：仅 Stable/Beta 渠道、人工版本号、中央部署合同、按 SHA 回滚。

## 安全底线

- 不把凭据、令牌、密文或上游错误正文写入日志、报告或仓库。
- 不绕过中央门禁，不强制推送或改写历史。
- 普通 MCP 授权不等于 Action Worker 工程执行授权。
