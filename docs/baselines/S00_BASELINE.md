# S00 基线报告

本报告只记录在本机可复现的实测值，不使用预测值。所有基准使用内存 SQLite 与合成数据，不接触生产凭据或真实上游服务。

## 环境

- 日期：2026-12-16
- Node.js：`v26.13.0`（中央基准为 26.13.1，存在补丁版本差异，已记录为已知偏差）
- 包管理器：npm（`package-lock.json` 为唯一锁文件）；pnpm 在本机受 PowerShell 执行策略限制
- 平台：Windows，内存 SQLite（`node:sqlite`）模拟 D1

## 测试基线

| 项目 | 修改前 | 修改后 |
|---|---|---|
| `npm run typecheck` | 通过 | 通过 |
| `npm test` | 39 通过 / 0 失败 | 53 通过 / 0 失败 |
| 新增安全回归 | - | 14 |

新增回归覆盖：工具参数 Schema 校验、请求/响应容量上限、协议版本协商、凭据脱敏、OAuth 原子性与并发刷新、审批绑定失效、迁移顺序、上游响应上限。

## Worker 构建体积

命令：`npx wrangler deploy --dry-run --outdir dist`

- Total Upload：197.45 KiB
- gzip：48.17 KiB
- `dist/index.js`：202,188 字节（另含 source map 344,157 字节，不参与部署传输）

## 延迟与数据库开销

命令：`node --experimental-strip-types --experimental-sqlite benchmarks/baseline.mjs`（200 次迭代）

| 指标 | P50 | P95 | P99 |
|---|---|---|---|
| OAuth Token 校验 | 0.077 ms | 0.217 ms | 0.543 ms |
| `tools/list` | 0.022 ms | 0.096 ms | 0.224 ms |
| `tools/call`（含 1 次 D1 查询） | 0.027 ms | 0.064 ms | 0.225 ms |

- 单次 OAuth 校验的 D1 查询数：**1**
- Runner 空队列 tick（`maintainDispatches`）：**4 条语句、0.448 ms**

## 本机无法实测的指标

以下指标需要真实 Workers/Cloudflare 运行环境，本机无法得到可信实测值；方法已确定，待部署后由平台指标补充：

- 冷启动与热调用耗时（Workers 启动指标）
- 真实 Worker CPU 时间与子请求数
- 生产 D1 查询延迟
- Runner 空闲轮询的网络与队列开销

不在此处填写推测值，避免将预测当作基线。
