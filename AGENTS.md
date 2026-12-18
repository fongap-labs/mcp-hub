# 智能体指南
请先阅读中央规范：https://github.com/fongap-labs/action-worker/blob/main/docs/AGENT_POLICY.md
仓库约定见 docs/README.md；冲突以中央规范为准。main 为唯一 PR 目标（dev 已停用）；保留 MCP 模块、OAuth Resource、工具标识、Runner 协议、HTTP 路径、数据库结构与客户端兼容合同；生产部署只走 Action Worker；不写凭据、不覆盖既有加密密钥；接口/注释/日志用英文，维护文档用简体中文；提交前 npm run validate。
