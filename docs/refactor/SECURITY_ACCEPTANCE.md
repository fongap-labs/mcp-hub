# 安全与权限验收清单（S14-03）

本清单把每项安全控制映射到实现与可执行证据。只列真实存在的测试；未验证项明确标注。

| 控制 | 实现 | 证据（测试） |
|---|---|---|
| MCP 认证与 OAuth Resource 隔离 | `src/oauth.ts`、`src/gateway/router.ts` | `tests/integration.test.js`、`tests/security-acceptance.test.js` |
| 工具授权过滤（不可列出/不可调用） | `src/gateway/router.ts` | `tests/router-hardening.test.js`、`tests/security-acceptance.test.js` |
| 工具参数 JSON Schema 校验 | `src/core/schema.ts` | `tests/router-hardening.test.js`、`tests/core-contracts.test.js` |
| GitHub Owner 隔离、绝不回退其他 Token | `src/services/github/tools.ts`、`src/github.ts` | `tests/integration.test.js` |
| 凭据加密存储、Agent 不可导出明文 | `src/crypto.ts`、`src/adapters/cloudflare.ts` | `tests/integration.test.js` |
| 访问/刷新令牌轮换与重放撤销 | `src/oauth.ts` | `tests/token-rotation.test.js` |
| 审批绑定（工具、参数摘要、策略/授权版本） | `src/approval.ts`、`src/admin.ts` | `tests/integration.test.js`、`tests/approval.test.js` |
| 管理端身份（Access + 本地 TOTP，禁止重复使用） | `src/access.ts`、`src/admin.ts`、`src/totp.ts` | `tests/integration.test.js`、`tests/self-hosted-entry.test.js` |
| 错误路径不泄露凭据/内部细节 | `src/gateway/router.ts`、`src/gateway/redaction.ts` | `tests/security-acceptance.test.js`、`tests/router-hardening.test.js` |
| 请求/响应与流式容量上限 | `src/http.ts`、`src/gateway/router.ts` | `tests/router-hardening.test.js`、`tests/github-limits.test.js` |
| SSRF 与网络目标策略 | `src/core/network-guard.ts`、`src/adapters/platform.ts` | `tests/network-guard.test.js`、`tests/github-logs.test.js` |
| Runner/Runtime/MCP 信任域隔离 | `runtime/start-*.ts`、`src/control/runner-registry.ts` | `tests/runner-daemon.test.js`、`tests/runtime-authenticated-executor.test.js`、`tests/self-hosted-entry.test.js` |
| 数据保密等级与执行位置 | `src/core/classification.ts`、`src/core/policy.ts` | `tests/classification.test.js` |
| 节点信任、权限交集、转发循环 | `src/core/node-trust.ts`、`permission-intersection.ts`、`forwarding-guard.ts` | `tests/node-trust.test.js`、`tests/permission-intersection.test.js`、`tests/forwarding-guard.test.js` |
| 恶意上游与路径注入 | `src/github.ts` | `tests/malicious-upstream.test.js` |

## 未验证（如实记录）

- 真实 Cloudflare 生产环境中的 Access/MFA 与凭据配置。
- 真实第三方 MCP 客户端与 Agent 的互操作。
- HomeServer / Server Edge 的实际部署与网络分区。
- 渗透测试或外部安全审计。

以上不得以本地模拟结果替代。
