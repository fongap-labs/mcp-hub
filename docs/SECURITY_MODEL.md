# 安全模型

本文件描述 MCP Hub 的信任边界、默认控制与明确限制。实现、配置和测试是事实来源；漏洞报告渠道见 [SECURITY.md](../SECURITY.md)，生产部署前置条件见 [中央部署](CENTRAL_DEPLOY.md)，验收证据见 [安全验收清单](refactor/SECURITY_ACCEPTANCE.md)。

## 信任边界

| 边界 | 职责 | 不信任什么 |
|---|---|---|
| 公共 Hub（Cloudflare Worker） | 协议接入、认证、权限、审批、凭据、路由、轻量专业计算、Runner 调度 | 客户端输入、工具参数、上游响应 |
| 可信 Runtime / HomeServer | 任务正文、模型上下文、Agent 执行、私有能力、Benchmark | 公共网络与未认证请求 |
| Runner | 注册、领取任务引用、续租、对账；不保存任务正文 | Runtime 与普通 MCP 客户端 |
| MCP 客户端 / Agent | 通过 OAuth 获得受限工具权限 | 不能读取或导出上游凭据 |
| Agent Benchmark | 在可信 Runtime 侧执行，场景与验证器独立 | 被测 Agent 的自述结果 |

**隔离边界**：共享 Hub 不提供 `fongap-bot`、Action Worker 的任务提交、执行或权限代理工具。即使 GitHub Owner 相同，普通 MCP 客户端授权也不代表获准调用 Fongap Labs 的自动化机器人。专用 Agent 入口由 Action Worker 的 GitHub 原生工作流提供，使用独立的身份白名单与仓库能力校验，不复用共享 MCP 的授权。共享 Hub 不保存或签发 GitHub App 私钥及执行令牌。

## 默认控制

| 环节 | 机制 |
|---|---|
| MCP 首次连接 | OAuth 授权码 + PKCE S256。浏览器先通过 Cloudflare Access；默认 `access-totp` 仍需 Hub 本地 TOTP；仅在 Access 已强制执行 MFA 且显式配置 `MCP_AUTH_MODE=cloudflare-mfa` 时不再重复输入本地动态码。OAuth 同意始终需要明确确认 |
| 客户端注册 | 动态注册；**默认禁止访问**，管理员在 `/admin` 批准后才允许 OAuth 登录 |
| 客户端权限 | 每个客户端单独指定允许的 Owner、Resource 与工具。访问令牌默认 15 分钟有效（可配置 5–60 分钟）；声明 `refresh_token` 的客户端获得 30 天滚动刷新令牌，授权绝对上限 90 天 |
| 上游凭据录入 | 管理员通过 `/admin` 输入。浏览器以 RSA-OAEP-256 加密随机 AES-256-GCM 密钥，再用 AES-GCM 加密凭据，全程 HTTPS |
| 存储 | D1 只保存 AES-256-GCM 密文、随机 96 位 IV 与密钥版本；Owner 作为认证附加数据（AAD），防止密文跨账号交换 |
| 加密密钥 | Workers Secrets `MCP_KEYRING_JSON`（数据密钥环）、`MCP_INGEST_JWK`（浏览器录入 RSA 私钥）、`MCP_RUNTIME_KEY`（可选，Runtime 派发接口）；不写入仓库或数据库 |
| 上游请求 | 按需解密，只发送到固定上游 Origin（如 `https://api.github.com`）的 Authorization 头；响应只返回受控字段 |
| 路由 | 按 Owner 大小写不敏感精确映射；未配置、停用或未授权时立即拒绝，**绝不回退其他凭据** |
| 写操作 | 默认关闭。需 `GMC_WRITE_MODE=approval`、客户端写权限、OAuth 同意，并逐笔人工审批（10 分钟过期）。结果不确定的写操作不自动重试 |
| 管理界面 | 与 MCP 工具隔离。Cloudflare Access 身份 + 已强制 MFA + 本地 TOTP（默认），配合 HMAC 签名的 HttpOnly/Secure/SameSite Cookie、CSRF 校验与严格 CSP；会话 30 分钟 |
| 日志与响应 | 无 Token 导出接口；不记录 Header、请求体、上游错误原文或异常堆栈；已知 Token 字样会尝试脱敏 |
| 撤销 | 管理员可停用/删除连接或撤销客户端；撤销客户端后其访问令牌立即失效 |

## 明确限制

- 加密不能阻止所有泄露：调用上游时凭据必须在受信任内存中短暂解密；Cloudflare 账号被接管、代码被篡改、浏览器受感染或授权客户端滥用权限仍可能造成损失。不承诺绝对安全。
- MCP 访问令牌可能被 Agent 输出；其影响被限制在有效期与已批准的 Owner 范围内，不等同于 GitHub PAT 泄露。
- 可选的文件读取默认关闭，因为仓库文件可能包含意外提交的机密。
- 本项目**未声称通过任何审计或认证**。真实浏览器 Access/MFA、第三方 MCP 客户端互操作、渗透测试与 HomeServer 部署验收属于 Phase B，尚未完成。
- 边缘 WAF 限速、Cloudflare 账户 MFA 与 Access 应用策略是生产部署的必需外部配置；项目内置的 IP 窗口计数不能替代它们。
