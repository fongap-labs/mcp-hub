# 自托管部署合同（S12）

自托管入口复用与 Cloudflare Worker 相同的共享核心（`src/app.ts`），运行在 Node.js 上，使用本地 SQLite 与本地队列。HomeServer 离线不影响任何云端功能；自托管也不依赖 Cloudflare Access。

## 运行方式

不使用 Docker（需要 Node.js 26）：

```bash
node --experimental-strip-types --experimental-sqlite runtime/self-hosted/bin.ts serve \
  --port 8787 --database ./data/mcp-hub.db
```

使用 Docker Compose：

```bash
docker compose up --build
```

- 容器内监听 `0.0.0.0:8787`（显式 `MCP_ALLOW_EXTERNAL_BIND=1`），宿主机只发布 `127.0.0.1:8787`。
- 数据保存在命名卷 `mcp-hub-data`（`/data/mcp-hub.db`）。

## 默认安全行为

- 未显式允许时只绑定回环地址。
- `/admin` 在回环部署下由本地 TOTP 会话保护（`MCP_LOCAL_IDENTITY=enabled` 仅对回环 HTTP 生效）；不存在 Cloudflare Access 时不放宽任何校验。
- MCP 入口仍要求 OAuth 授权；`/health` 可匿名读取。
- 迁移在启动时按文件名顺序自动应用。

## 密钥与持久化（重要）

首次启动会在内存中生成密钥环、TOTP、Cookie 密钥与 RSA ingest 密钥。这些密钥不落盘，**进程重启后已保存的 GitHub 连接将无法解密**。用于长期运行时，必须通过环境变量提供稳定密钥（沿用 Worker 的变量名）：

```
MCP_KEYRING_JSON  MCP_ACTIVE_ID  MCP_INGEST_JWK  MCP_TOTP_SECRET  MCP_COOKIE_KEY
```

环境变量中的配置优先于本地生成值。不要把密钥写入镜像、compose 文件或仓库。

## 限制

- 本地队列为进程内实现，进程退出即丢失未处理消息；需要持久队列时应使用 Cloudflare Queues 或外部队列。
- 真实 Docker 构建与运行需在具备 Docker 的环境验收；本仓库只能验证参数解析与部署文件内容。
- HomeServer / Server Edge 的实际关系需在 `internal-vault` 核实。
