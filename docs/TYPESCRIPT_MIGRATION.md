# TypeScript 迁移

此次变更将 Cloudflare Worker 运行时模块从 JavaScript 转为严格模式的 TypeScript，同时保留公开 HTTP 路径、MCP 工具标识符、OAuth 授权字段和 D1 migrations。

- Worker 入口：`src/index.ts`（Wrangler 直接构建 TypeScript Worker）。
- 浏览器访问的 `/admin/app.js` 仍由模板字符串输出 JavaScript，以保持现有浏览器行为。
- 开发脚本仍使用 Node.js `.mjs`，现有测试仍使用 `.js`，并通过中央 Node.js 26.13.1 运行时导入 TypeScript 模块。
- `runtime/*.mjs` 兼容转发文件与 `tests/helpers/access.js` 转发已退役（S01-08）；Runtime 实现、测试助手和中央测试包统一使用 TypeScript 源码。
- `src/types.ts` 定义 Worker 环境、D1 API、OAuth 和 MCP 身份验证合同，不使用 `any`。
- `npm run typecheck` 使用 strict 和 `noUncheckedIndexedAccess` 执行 `tsc --noEmit`。
- `npm run validate` 执行类型检查和所有 Node 集成/安全测试。
- 仅因语言迁移不需要数据库结构迁移、Token 重新加密、Token 轮换或客户端重新授权。
- Action Worker 的 `CI Evidence`、`PR Governance` 和 `validate-merge` 全部通过前不得部署。

TypeScript 类型声明不能替代运行时输入校验或服务端访问控制。
