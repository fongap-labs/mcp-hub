# 发布与回滚（S14-10）

本文件定义 MCP Hub 的发布前检查、渠道与回滚流程。部署本身由 Action Worker 中央合同执行，本仓库不保留独立部署工作流。

## 渠道

- 仅保留 **Stable** 与 **Beta** 两个渠道；不创建其他长期渠道。
- 版本号由人工在 `package.json` 指定：不自动生成、不由脚本递增。
- Beta 先验证，Stable 只接收已验证的提交。

## 发布前检查

1. `npm run validate`（类型检查 + 全部测试）。
2. `node scripts/release-check.mjs`：显式 semver、无自动版本脚本、无源仓库部署工作流、渠道合法。
3. 中央 CI Evidence、PR Governance、validate-merge 在**确切当前提交**上全部通过。
4. 台账 `docs/refactor/progress.json` 与 `docs/refactor/ACCEPTANCE_AUDIT.md` 已更新。
5. 部署产物、迁移与回滚方案已复核（数据库迁移必须前向兼容）。

## 部署

- 只能通过 Action Worker 的 source-script 部署合同，使用不可变 main SHA。
- 不使用 `wrangler deploy` 在本机直接发布生产。
- 部署凭据由中央凭据路由提供，不写入仓库、镜像或日志。

## 回滚

1. 确定上一已知良好的 **main 合并提交 SHA**（以 central CI 记录为准，不凭记忆）。
2. 通过同一中央部署合同重新部署该 SHA；**不得强制推送或改写历史**。
3. 数据库迁移若已执行且不向后兼容，回滚必须同时给出前向修复方案；不得删除生产数据。
4. 回滚后验证：`/health`（ready 与构建 SHA）、OAuth 元数据、未授权 MCP 访问被拒绝、管理后台可登录。
5. 在台账与本文件中记录回滚原因、SHA、验证结果与后续修复 PR。

## 不承诺

- 免费资源不代表无限容量或绝不中断；额度耗尽时必须诚实反映。
- 备份不等于高可用；恢复演练见 S14-13。
