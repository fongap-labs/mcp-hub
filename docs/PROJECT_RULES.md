# MCP Hub 项目规则

本文件记录 MCP Hub 仓库专属规则；通用智能体规则见根目录 AGENTS.md（全组织逐字一致）。

- 仓库约定见 docs/README.md；main 为唯一 PR 目标（dev 已停用）。
- 保留 MCP 模块、OAuth Resource、工具标识、Runner 协议、HTTP 路径、数据库结构与客户端兼容合同。
- 生产部署只走 Action Worker；不写凭据、不覆盖既有加密密钥；提交前运行 
pm run validate。