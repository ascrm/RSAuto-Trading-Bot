# RSAuto-Trading-Bot

币安 USDⓈ-M 永续合约与现货行情监控、多策略自动交易、回测复盘、WFA 量化优化与 AI 审计系统（Rust 重构版）。

采用**单进程双运行时架构**（Tokio 异步网关与交易引擎 + Rayon 独立 CPU 计算池），通过进程内 `InMemoryBus` 替代 Redis，零重写复用 React 19 前端与原生 Parquet 行情数据湖。完整重构设计见 [Rust重构完整方案.md](docs/Rust重构完整方案.md)。

## 核心特性

- **单进程双运行时与防饥饿通信**
  - Tokio 负责 Axum REST/SSE/WebSocket 网关、交易引擎、交易所 REST/WS 流与 SQLite IO；Rayon 独立线程池负责回测与 WFA 参数搜索，互不阻塞。
  - 默认使用 `InMemoryBus`（零 Redis 依赖），保留 `BusAdapter` trait 以便后续扩展 Redis。
  - WebSocket Hub 内置 256/256 双优先队列，确保 `RISK_ALERT` 与 `PONG` 永远优先于高频 `TICKER_UPDATE` 洪泛。
- **精度分层与全原生存储**
  - 实盘/模拟盘订单、余额、风控仓位与 SQLite 26 表账本统一使用 `rust_decimal::Decimal`（核心金额列以规范化 `TEXT` 定点数存储）。
  - 技术指标、回测与 WFA 热循环使用 `f64`，通过 Golden Parity 测试与原 Python 实现对齐。
  - 原生 `arrow`/`parquet` 读写 `data/market/` 下全部 412 个行情数据湖文件，支持缺失区间检测与 Binance Vision 归档同步。
- **交易策略、执行与硬风控**
  - 内置 `S1`（Donchian 顺势突破 + 独立追踪止损）与 `S2A` / `S2B`（衍生品衰竭策略）。
  - 提供 `PaperBroker` 与 `BinanceBroker`（2026 Algo 条件保护单、`-4116` 与超时 `openAlgoOrders` 对账、直连 / HTTP CONNECT / SOCKS5 代理隧道）。
  - 零净值异常拦截（存在持仓且净值 ≤ 0 时强制重拉并拒绝误触发 Kill Switch）、部分成交幂等去重与全量保护单补挂、L0–L3 实盘漂移监控（按 `PAPER`/`LIVE` 模式隔离）。
- **Rayon WFA 优化器、盲测锁箱与 AI 审计**
  - 多币共享保证金 Walk-Forward 评估、`NEXT_BAR_OPEN` 撮合、12 项准入门禁（9 项硬门禁 + 3 项高原门禁）与参数高原 `J(θ)` 评分。
  - Holdout 盲测锁箱：对称重叠率拦截（`>50%`）、SQLite 原子 CAS 单次解封、DEV 读取严格排除 `dev_end_ms` K 线（零 1-bar 泄漏）。
  - HMAC-SHA256 签名策略参数包与单 `ACTIVE` 唯一约束；AI 优化顾问配备 6 项反幻觉校验；量化对话助手提供 8 个只读工具、上下文白名单（≤ 1024 B）与增量 UTF-8 SSE 流式输出。

## 目录结构

```text
RSAuto-Trading-Bot/
├── Cargo.toml                  # Workspace 清单与统一依赖（clippy 禁用生产代码 unwrap/expect）
├── .env.example                # 运行模式、代理、API 密钥与 LLM 配置模板
├── migrations/
│   └── 0001_init_schema.sql    # SQLite 26 表初始化结构（WAL + TEXT 定点数金额列）
├── crates/
│   ├── bot-domain/             # 枚举、配置、环境变量隔离、DTO 契约与日志脱敏
│   ├── bot-core/               # 纯同步零 IO：指标、S1/S2 策略、风控与回测核心
│   ├── bot-storage/            # SQLite 26 表仓储、Parquet 数据湖与旧库迁移
│   ├── bot-bus/                # BusAdapter trait 与双优先队列 InMemoryBus
│   ├── bot-exchange/           # 限频器、代理 WS 隧道、REST、行情/用户流与双 Broker
│   ├── bot-engine/             # 交易引擎、订单协调、风控监控、漂移监控与对账器
│   ├── bot-optimizer/          # WFA、高原评分、Holdout 锁箱、签名参数包、AI 顾问与助手
│   └── bot-server/             # Axum 网关（44 REST/SSE + /ws）、静态托管与 CLI 入口
├── frontend/                   # React 19 + TypeScript + Vite 前端（零重写复用）
├── data/
│   └── market/                 # 原生 Parquet 行情数据湖（412 个文件）
├── tests/
│   └── fixtures/               # 从参考实现导出的 Golden Parity / WFA 基准数据
└── docs/
    └── Rust重构完整方案.md     # 完整重构设计与验收规范
```

## 环境要求

- **Rust**：1.85+（Windows 需安装 MSVC Build Tools 2022 与 Windows SDK）
- **Node.js**：20+（仅前端开发或重新构建 `frontend/dist` 时需要）

## 快速启动

1. **配置环境变量（可选）**

复制 `.env.example` 为 `.env`。默认 `RUN_MODE=PAPER`（模拟盘），无需配置交易所密钥；如需代理访问币安，填写 `BINANCE_PROXY` 或 `HTTPS_PROXY`。

常用环境变量：
- `RUN_MODE`：`PAPER`（默认）/ `TESTNET` / `LIVE`
- `BUS_BACKEND`：`memory`（默认）
- `GATEWAY_HOST` / `GATEWAY_PORT`：默认 `127.0.0.1` / `8000`
- `BOT_DATA_DIR` / `BOT_ENV_PATH`：可选，用于隔离数据目录与 `.env`（优先级：进程环境变量 > `.env` > 默认值）
- `OPT_MAX_WORKERS`：可选，覆盖 Rayon CPU 计算池线程数（默认 `max(1, CPU - 2)`，范围 `1..=32`）
- `PROFILE_SIGNING_SECRET`：可选，覆盖策略参数包 HMAC 签名密钥（默认在 `data/.profile_hmac.key` 生成）
- `OPT_LLM_BASE_URL` / `OPT_LLM_API_KEY` / `OPT_LLM_MODEL` / `OPT_LLM_TIMEOUT_SEC`：可选，启用 AI 优化顾问与量化对话助手

2. **启动后端服务**

```powershell
cargo run --release -p bot-server -- serve --host 127.0.0.1 --port 8000
```

省略子命令时默认以 `serve` 启动，并读取 `.env` 中的 `GATEWAY_HOST` / `GATEWAY_PORT`。

3. **启动前端**

开发模式（热更新）：

```powershell
npm --prefix frontend install
npm --prefix frontend run dev
```

访问 `http://127.0.0.1:5173`。

生产单端口托管模式：构建 `frontend/dist` 后，`bot-server` 会自动提供静态资源与 SPA 回退：

```powershell
npm --prefix frontend run build
cargo run --release -p bot-server
```

访问 `http://127.0.0.1:8000`。

## CLI 子命令

```powershell
# 启动统一网关 + 交易引擎（默认）
bot-server serve --host 127.0.0.1 --port 8000

# 从旧版 Python SQLite 账本一次性迁移至新规范化账本
bot-server migrate-legacy --from path\to\old.db --to data\trading.db --scope all

# 运行离线优化器会话（加 --no-ai 可跳过 LLM 调参）
bot-server optimize run --strategy s1_donchian --timeframe 1h --months 12 --rounds 4 --trials 20 --min-trades 80

# 解封指定会话的 Holdout 盲测区间（单次原子操作）
bot-server optimize unseal <session_id>
```

## 质量门禁与测试

```powershell
# 后端格式、静态检查与全量测试
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# 离线运行（依赖已缓存时）
cargo clippy --workspace --all-targets --offline -- -D warnings
cargo test --workspace --offline

# 前端类型检查与构建
npm --prefix frontend run typecheck
npm --prefix frontend run build
```

主要测试套件：
- `bot-core/tests/golden_parity.rs`：技术指标、风控、S1（`close` / `next_open`）与 S2 回测对齐测试
- `bot-optimizer/tests/golden_wfa.rs`：多币共享保证金 WFA、效用分与高原综合分对齐测试（`< 1e-4`）
- `bot-storage/tests/storage_integration.rs`：SQLite 26 表约束与 412 个 Parquet 文件读取测试
- `bot-server/tests/security_regressions.rs`：12 项安全与审计回归测试（LIVE 三重守卫、环境变量隔离、零净值防误强平、部分成交去重与纯止盈补挂、`-4116` 对账、WS 队列防饥饿、Holdout 锁箱、`PAPER`/`LIVE` 漂移隔离、SSE 增量 UTF-8 解码、日志脱敏、AI 6 项防幻觉校验、参数包 HMAC 篡改拦截与单 `ACTIVE`）

## 安全提示

- 服务默认绑定 `127.0.0.1` 且运行于 `PAPER` 模拟盘模式；切勿在未配置反向代理鉴权与防火墙时将网关暴露至公网。
- 从 `PAPER` / `TESTNET` 切换至 `LIVE` 受三重硬守卫保护：必须输入确认词 `LIVE`、配置主网 `BINANCE_API_KEY` / `BINANCE_API_SECRET`，且当前模式无未平仓位。
- 日志输出与 HTTP 错误响应自动对 `Bearer`、`sk-*`、`api_secret`、`signature`、`listenKey`、代理 URL 凭据与 Telegram Bot Token 进行脱敏。
