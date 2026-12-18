# MCP 协议版本与测试合同

本文件锁定 MCP Hub 网关在执行时实现的协议版本、兼容范围与验收方式。机器可读状态见 `docs/refactor/progress.json`（S02-01、S02-02）。

## 锁定版本

- **现代版本（modern）**：`2026-07-28`。无状态协议：版本、客户端信息与能力随每个请求的 `_meta` 传递，不使用 `initialize` 握手。
- **兼容版本（legacy）**：`2025-11-25`、`2025-06-18`、`2025-03-26`。保留 `initialize` 握手与旧版 Streamable HTTP 语义，现有客户端不受影响。
- 常量的唯一来源是 `src/gateway/protocol.ts`：`MODERN_PROTOCOL_VERSIONS` 与 `LEGACY_PROTOCOL_VERSIONS`；`supportedProtocolVersions()` 按现代在前、旧版在后的顺序返回。

## 现代版本的关键合同

来源：官方 specification `2026-07-28` 的 changelog、Streamable HTTP、Versioning、Tools、Discovery、Caching 与 Pagination 页面。

- **元数据必填**：每个请求的 `_meta` 必须包含 `io.modelcontextprotocol/protocolVersion` 与 `io.modelcontextprotocol/clientCapabilities`；缺失返回 `-32602`（HTTP 400）。
- **头部镜像**：`MCP-Protocol-Version` 必须与 `_meta` 版本一致；`Mcp-Method` 必须与请求方法一致；`tools/call`、`resources/read`、`prompts/get` 还需 `Mcp-Name` 与 `params.name`/`params.uri` 一致（支持 `=?base64?...?=` 编码）。不一致返回 `HeaderMismatch`（`-32020`，HTTP 400）。
- **版本协商**：不支持的版本返回 `UnsupportedProtocolVersion`（`-32022`，HTTP 400），`data.supported` 列出全部支持版本。
- **发现**：`server/discover` 必须实现，返回 `supportedVersions`、`capabilities`、`instructions` 与 `_meta['io.modelcontextprotocol/serverInfo']`。
- **结果类型**：所有结果必须带 `resultType`（当前为 `complete`）。
- **缓存提示**：`server/discover`、`tools/list` 等结果必须带 `ttlMs` 与 `cacheScope`。工具清单依赖调用方授权，使用 `private`；发现结果与调用方无关，使用 `public`。
- **分页**：列表 RPC 使用不透明游标；无 `nextCursor` 表示结束；非法游标返回 `-32602`。
- **未知方法**：现代请求返回 HTTP 404 与 `-32601`。
- **错误码分区**：`-32020`～`-32099` 由 MCP 规范保留；实现自定义错误不得占用。

## 官方 SDK 评估结论（S02-02）

`@modelcontextprotocol/sdk` 当前版本 `1.32.2`，解包体积约 4.49 MB，依赖 Express、`raw-body`、`cross-spawn`、Hono、JOSE、AJV、Zod 等 Node 导向组件（`engines: node >= 18`）。完整包不适合 Cloudflare Workers 运行时；仅个别子路径可用。

**结论**：不整体引入官方 SDK。继续使用仓库内 Workers 原生的轻量网关实现，以官方 specification 为行为依据；如需某个子模块，须单独评估其依赖与 Workers 兼容性，并在台账记录。

## 测试合同

- `tests/router-hardening.test.js`
  - 协议代际判定：带现代 `_meta` 或无 `_meta` 但带现代头部的请求走无状态路径；其余保持握手语义。
  - `-32020`：缺失/不一致的 `MCP-Protocol-Version`、`Mcp-Method`、`Mcp-Name`。
  - `-32022`：未知版本，且 `data.supported` 顺序稳定。
  - `-32602`：缺失 `clientCapabilities`、非法游标。
  - `server/discover`：版本清单、`resultType`、`cacheScope`、`serverInfo`。
  - `tools/list`：`ttlMs`、`cacheScope`、分页游标。
  - `tools/call`：`resultType`、名称头部校验（含 Base64）。
  - 现代 `initialize` 返回 404 `-32601`；旧版 `initialize` 协商行为不变。
- `tests/integration.test.js`：完整 OAuth 与旧版握手链路保持通过。

## 实现状态

- 已实现：SSE 响应流、`subscriptions/listen` 长连接、结构化输出、进度与取消传播（对应台账 S02-04 至 S02-09，已合并）。
- 未实现：MRTR（`InputRequiredResult`）。这是已知限制，本文不宣称该能力；需要时按新任务单独评估。
