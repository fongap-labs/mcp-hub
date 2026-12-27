# MCP Hub · 仓库架构（中央模板试点）

> 本文件按中央治理仓库架构模板生成，为 G-009 单仓试点。中央架构权威为 `fongap-labs/action-worker/docs/ARCHITECTURE_GOVERNANCE.md`；本仓只填本仓事实，不复制中央规则。

## 1. 仓库身份与分类
- 仓库标识：`fongap-labs/mcp-hub`；分类：产品（公开活跃）
- 默认分支：`{DEFAULT_BRANCH}`（从平台元数据与中央策略读取，不硬编码）
- 与中央的分工：Action Worker 管规则、门禁与部署合同；本仓管 MCP Hub 源码、真实产品测试与发布输入

## 2. 目录边界
| 路径 | 职责 | 是否受中央模板约束 |
|---|---|---|
| `src/` | Cloudflare Worker：协议网关、权限、审批、凭据、连接器、管理后台 | 否 |
| `runtime/` | 可信 Runtime、Runner、自托管入口与 Agent Benchmark | 否 |
| `.github/workflows/` | 标准 Action Worker 桥接入口（引用中央模板版本） | 是 |
| `docs/` | 本仓工程、安全模型与部署说明 | 是（本文件） |

详细目录说明见 [README.md](../README.md)。

## 3. 上下游与事件入口
- 上游触发来源：中央 Action Worker 调度与 PR 事件（默认分支为唯一 PR 目标，停用分支见 `AGENTS.md`）
- 客户端入口：`/` 与 `/github`、`/stats`、`/synthetic` 等独立 MCP 服务入口，OAuth 2.1（PKCE）
- 下游消费者：MCP 客户端 / Agent；生产部署只走 Action Worker 中央部署合同
- 事件与权限合同来源：`docs/SECURITY_MODEL.md`、`docs/CENTRAL_DEPLOY.md`、`docs/RUNNER_RUNTIME_AUDIT.md`

## 4. 信任边界与凭据范围
- 公共 Hub 与可信域分离：公共 Hub 只保存任务引用，不接触任务正文、模型上下文或 Agent 内部状态
- 凭据保险库：AES-256-GCM 加密存储，凭据绑定租户与连接器且永不经工具导出；上游 Token 只在受信任内存中短暂解密
- 凭据作用域：仅配置示例文件（`.dev.vars.example` 非真实凭据）；禁止写入任何密钥值或覆盖既有加密密钥

## 5. 构建、测试与发布链
- 构建与本地命令：`npm ci`、`npm run validate`（Node.js 24.24.0；`package-lock.json` 为唯一锁文件）
- 产品测试入口：`npm run validate` 与 `runtime/` 下 Benchmark；以真实运行结果登记必测表，不用静态存在性代替
- 中央测试包接线状态：见 `evidence/central-template-coverage-2026-12-27.json` 与 `B05-project-required-tests.md`（未接线项保持未验证）
- 发布与回退入口：`docs/RELEASE_ROLLBACK.md`；生产发布只走 Action Worker 中央部署合同，就绪以 `/health` 验证

## 6. 必测、证据与迁移
- 必测表引用：`ledger/B05-project-required-tests.md`；十二领域引用：`ledger/C01-domain-register.md`
- 证据索引：仓库真实运行编号与中央门禁记录按 `tools/verify-a06-tests.mjs` 与运行日志追踪，缺项标未验证
- 例外登记（范围/负责人/到期日）：暂无；如需例外须经负责人审批并写明到期日
- 迁移规则引用：`fongap-labs/action-worker/docs/ARCHITECTURE_GOVERNANCE.md` §15
