# RSAuto-Trading-Bot：Rust 全量后端重构完整方案

> **文档状态**：定案基准版（Architecture & Implementation Blueprint）  
> **目标仓库**：`d:\Code\Github\RSAuto-Trading-Bot`  
> **源参考仓库**：`d:\Code\Github\Auto-Trading-Bot`（仅只读参照，不改动原仓库）  
> **编制日期**：2026-12-29

---

## 目录

1. [重构背景、目标与决策总览](#1-重构背景目标与决策总览)
2. [总体架构与运行时并发模型](#2-总体架构与运行时并发模型)
3. [Cargo Workspace 目录规划与依赖选型](#3-cargo-workspace-目录规划与依赖选型)
4. [核心量化引擎与数值精度规范（bot-core）](#4-核心量化引擎与数值精度规范bot-core)
5. [数据存储与迁移策略（bot-storage）](#5-数据存储与迁移策略bot-storage)
6. [交易所接入、风控闭环与状态机设计（bot-exchange + bot-engine）](#6-交易所接入风控闭环与状态机设计bot-exchange--bot-engine)
7. [防过拟合优化器与 AI Agent 架构（bot-optimizer）](#7-防过拟合优化器与-ai-agent-架构bot-optimizer)
8. [前后端契约零破坏规范（bot-server + frontend）](#8-前后端契约零破坏规范bot-server--frontend)
9. [分阶段实施里程碑与工期规划（Phase 0 ~ Phase 5）](#9-分阶段实施里程碑与工期规划phase-0--phase-5)
10. [数值对拍与质量门禁体系](#10-数值对拍与质量门禁体系)
11. [关键技术风险与规避清单](#11-关键技术风险与规避清单)
12. [附录：Windows 环境初始化快速指南](#12-附录windows-环境初始化快速指南)

---

## 1. 重构背景、目标与决策总览

### 1.1 原项目现状盘点（`Auto-Trading-Bot`）

原后端为 Python 3.11+ 异步双进程架构（FastAPI + TradingEngine + Redis），前端为 React 19 + TypeScript + Vite 6。无重度 PyTorch/pandas/scikit-learn 等 ML 生态绑定，`optuna` 仅为未安装的可选依赖，`duckdb`/`pyarrow` 仅用于单表 Parquet 读写，**非常适合全量迁移至 Rust**。

#### 后端源码规模（非空行口径，共 59 个 `.py` 文件，22,256 行）

| 模块 | 文件数 | 行数 | 核心职责 | Rust 迁移收益 |
|---|---:|---:|---|---|
| `optimizer/` | 15 | 6,556 | 多币种 WFA 组合仿真、高原检验、Holdout 锁箱、AI 诊断与只读对话 Agent | **极高**（Rayon 零拷贝并行加速 20x~100x） |
| `execution/` | 6 | 2,899 | `BinanceBroker`（2026 Algo 保护单）、`PaperBroker`、REST 客户端与权重限频 | **极高**（`Decimal` 账目安全 + 编译期状态校验） |
| `data/` | 6 | 2,837 | SQLite WAL 26 表账本、Parquet 行情湖、Binance Vision 归档同步 | **高**（移除 DuckDB/PyArrow 重依赖） |
| `engine/` | 7 | 2,674 | `trading_engine.py`（2,007 行）、对账器、健康监控、漂移监控、告警通知 | **极高**（拆解上帝类、消除并发竞态） |
| `gateway/` | 8 | 2,501 | 44 个 REST/SSE 路由、WebSocket Hub、回测进程池 | **高**（消除 Windows `spawn` 进程池开销） |
| `core/` | 4 | 2,075 | S1/S2A/S2B 指标与策略、风控以损定仓、单币回测（纯计算零 IO） | **极高**（天然纯同步零 IO Crate） |
| `config/` | 3 | 1,312 | Pydantic v2 DTO 契约、配置校验、`.env` 热更新与脱敏 | **高**（`serde` 编译期锁定前后端契约） |
| `bus/` | 4 | 678 | `BusAdapter` 协议、`InMemoryBus`、`RedisBus` | **中**（简化为内存总线，保留 trait 扩展位） |
| `streams/` | 3 | 486 | 币安公开行情流与私有成交推送流 | **高**（可控心跳、断线退避与代理隧道） |
| `(root)` | 3 | 238 | `__init__.py`、`launcher.py`、`logging_setup.py` | **高**（单二进制启动，移除双进程守护脚本） |
| **合计** | **59** | **22,256** | **全套量化交易、回测、优化与 AI 审计后端** | **显著提升稳定性、安全性与吞吐** |

> 补充资产盘点：
> - 后端测试：3 个文件，共 **1,731 行**（`test_backend_integration.py` 1,165 行、`test_core_regression.py` 136 行、`test_optimizer_guards.py` 430 行）。
> - 前端源码：`frontend/src/` 共 **78 个源码文件**（约 2.3 万行），含 React 19、TypeScript 5.7、Vite 6.1、Lightweight Charts v5、ECharts 5.6、Zustand 5、TanStack Query/Table/Virtual、Tailwind 3.4、decimal.js、zod。
> - 存量数据：`data/market/` 共 **24 MB / 412 个 `.parquet` 文件**（`funding_rate` 0.26 MB、`klines_futures` 3.71 MB、`open_interest_5m` 10.16 MB、`taker_ratio_5m` 9.87 MB）；`data/trading.db` **4.23 MB**（含 WAL 3.51 MB、SHM 0.03 MB，共 **26 张表**）。

### 1.2 重构要解决的 4 大根因痛点

1. **Python GIL 与 Windows `spawn` 进程池开销**：原 `backtest_worker.py` 与 `orchestrator.py` 被迫维护 `ProcessPoolExecutor`、`_WORKER_CTX` 跨进程对象复制与临时文件取消锁，启动慢且内存成倍放大。
2. **双进程 + Docker Redis 部署复杂度**：为避免计算阻塞事件循环，原版强制运维 `launcher + engine + gateway + Redis 容器`，增加了跨进程序列化开销和故障面。
3. **动态类型与 `float`/`Decimal` 混用风险**：历史审计报告 `BACKEND_GLOBAL_AUDIT.md` 暴露出 `KeyError`（如关回撤熔断即崩）、`REAL`/`TEXT` 混合列、嵌套 `config.mode` 绕过实盘守卫、WS 背压队列逻辑反转等典型运行时缺陷。
4. **实盘状态机单体膨胀**：`trading_engine.py` 单文件达 2,007 行，热切模式曾遗漏重建 `drift_monitor`、冷启动先建 Broker 后读 SQLite 配置，状态边界难以静态验证。

### 1.3 已拍板的核心架构决策总览

| 决策维度 | 最终拍板方案 | 核心理由 |
|---|---|---|
| **重构范围** | 在 `RSAuto-Trading-Bot` 全量 Rust 重构后端 | 一次到位根治动态类型、并发隐患与性能瓶颈 |
| **前端策略** | **零重写直接复用**现有 React 19 前端 | 控制变量、降低切换风险；Rust WASM 不擅长重图表金融终端 |
| **进程形态** | **默认单进程多运行时（Tokio + Rayon 内存总线，零 Redis）** | Rust 无 GIL，IO/计算天然物理隔离；保留 `BusAdapter` trait 退路 |
| **数据策略（策略 A）** | **Parquet 行情 100% 兼容复用 + SQLite 账本干净新建（升级 `Decimal TEXT`）** | 零重拉 412 个行情文件且支持黄金对拍；摆脱旧库 `REAL` 混合包袱 |
| **数值精度** | 资金/订单/风控/账本统一 **`rust_decimal::Decimal`**；指标/历史回测热循环 **`f64`** | 兼顾实盘资金零误差与回测/WFA 极致吞吐 |
| **质量门禁** | 黄金数值对拍 + `clippy -D warnings` + 实盘高危缺陷专项回归测试 | 确保逻辑零漂移，前置修复历史审计全部 P0/P1 阻断项 |

---

## 2. 总体架构与运行时并发模型

### 2.1 新架构全景图

```mermaid
flowchart TD
    UI["React 19 + TS 前端 (零重写复用)"]

    subgraph BIN["RSAuto-Trading-Bot 单二进制进程"]
        direction TB
        subgraph TOKIO["Tokio 异步多线程运行时 (IO / 实盘 / 网关)"]
            GW["bot-server: Axum REST + SSE + WS Hub"]
            BUS["bot-bus: InMemoryBus (高优控制/风控 与 行情物理分离)"]
            ENG["bot-engine: TradingEngine 子状态机集群"]
            EX["bot-exchange: REST限频 + Broker(Paper/Binance) + Market/User WS"]
            MON["Reconciler / HealthMonitor / DriftMonitor / AlertNotifier"]
            OPT_COORD["bot-optimizer: 优化会话编排 + Vault 锁箱 + AI Advisor / Chat Agent"]
        end

        subgraph RAYON["独立 Rayon 计算线程池 (CPU 密集隔离)"]
            BT_POOL["单币回测任务 (S1 / S2A / S2B)"]
            WFA_POOL["多币种 WFA + 高原邻域并行仿真 (Arc 零拷贝共享缓存)"]
        end
    end

    subgraph STORAGE["本地持久化存储 (bot-storage)"]
        SQLITE["SQLite WAL (26 表全新精确 Decimal Schema)"]
        PARQUET["Parquet 行情数据湖 (100% 兼容原 412 个文件)"]
        PROFILES["策略参数包 (SHA256 验签)"]
    end

    subgraph EXT["外部服务"]
        BINANCE_REST["Binance Futures/Spot REST + Testnet"]
        BINANCE_WS["Binance 公开/私有 WebSocket (HTTP/SOCKS5 代理隧道)"]
        VISION["Binance Vision Daily Metrics ZIP"]
        LLM["OpenAI-compatible LLM (SSE 流式 + Tool Calling)"]
        WEBHOOK["告警 Webhook"]
    end

    UI <-->|"HTTP /api/v1/* + SSE"| GW
    UI <-->|"WS /ws (双优先级队列)"| GW

    GW <--> BUS
    BUS <--> ENG
    ENG --> MON
    ENG <--> EX
    GW --> OPT_COORD

    GW -->|"spawn_rayon + AtomicBool取消"| BT_POOL
    OPT_COORD -->|"par_iter + AtomicBool取消"| WFA_POOL

    ENG <--> SQLITE
    GW <--> SQLITE
    OPT_COORD <--> SQLITE
    OPT_COORD <--> PARQUET
    BT_POOL -.->|"只读"| PARQUET
    ENG <--> PROFILES
    OPT_COORD <--> PROFILES

    EX <--> BINANCE_REST
    EX <--> BINANCE_WS
    GW --> VISION
    OPT_COORD <--> LLM
    MON --> WEBHOOK
```

### 2.2 单进程隔离机制与并发契约

1. **IO 与计算物理隔离**：
   - `tokio::runtime`（建议默认多核工作线程，处理所有 HTTP/WS/SSE/DB/实盘护盘 IO）**严禁**执行耗时超过 1ms 的回测、指标批算或 DuckDB/Parquet 重扫描。
   - 独立构建全局 `rayon::ThreadPool`（线程数默认 `max(1, num_cpus - 2)`，上限可由 `OPT_MAX_WORKERS` 配置），为 Tokio 实盘护盘和网关预留至少 2 个逻辑核。
   - Tokio 通过 `tokio::sync::oneshot` / `mpsc` 异步等待 Rayon 任务完成，**严禁在 Rayon 线程内反向阻塞调用 `Handle::block_on` 做数据库写入**；计算结果以结构体返回给 Tokio 侧统一落盘。
2. **零拷贝共享与瞬时取消**：
   - 优化器启动时一次性构造 `Arc<SymbolIndicatorCache>`，跨所有 Rayon 工作线程只读共享，彻底消除 Windows `spawn` 进程池的 pickle 序列化与多份内存拷贝。
   - 回测与优化任务均绑定 `Arc<AtomicBool>` 取消令牌，热循环每根 K 线/每个 Fold 检查一次 `Relaxed` 原子标志，实现毫秒级协作取消。
3. **局部 Panic 隔离与并发上限**：
   - Rayon 回测/优化外层包裹 `std::panic::catch_unwind`，单次参数组合异常仅标记该任务失败并广播错误事件，绝不拖垮交易引擎。
   - 设置并发门闩（`tokio::sync::Semaphore`）：单币回测默认最多并发 2 个，多币种优化会话默认同时仅运行 1 个，避免内存峰值叠加引发 OOM。
4. **优雅停机顺序（`CancellationToken`）**：
   1. 停止接收新 HTTP/WS 连接与新回测/优化任务；
   2. 置位全部在途回测/优化的 `AtomicBool` 取消标志并等待 Rayon 收尾（超时 5s）；
   3. 停止策略扫描循环，等待在途下单/移损临界区（`entry_lock`）执行完毕；
   4. 关闭币安 `MarketWS` 与 `UserDataWS`，刷新最后一次账户/风控快照；
   5. 执行 SQLite `PRAGMA wal_checkpoint(PASSIVE)` 并安全关闭连接池。
5. **保留双进程扩展退路**：
   - 所有网关 ↔ 引擎通信均经由 `bot-bus` 定义的 `BusAdapter` trait。默认编译与运行使用 `InMemoryBus`（零 Redis）；未来若确有“重启网关不断实盘引擎”需求，只需启用 `--features redis` 实现 `RedisBus`，即可输出 `bot-engine` 与 `bot-gateway` 两个独立二进制，上层业务代码零改动。

---

## 3. Cargo Workspace 目录规划与依赖选型

### 3.1 仓库目录树

```text
RSAuto-Trading-Bot/
├── Cargo.toml                      # Workspace 根配置、共享依赖版本与 lints
├── .cargo/
│   └── config.toml                 # 可选国内 crates.io 镜像加速配置
├── .env.example                    # 环境变量模板（与原项目保持键名兼容）
├── docs/
│   └── Rust重构完整方案.md          # 本文档
├── frontend/                       # 直接迁移自 Auto-Trading-Bot/frontend（零重写）
├── migrations/
│   └── 0001_init_schema.sql        # 全新精确 Decimal SQLite 26 表 DDL + 索引
├── data/                           # 运行时目录（可指向或拷贝原 data/market）
│   ├── market/                     # 兼容原 412 个 Parquet 行情文件
│   ├── strategy_profiles/          # HMAC/SHA256 参数包目录
│   ├── logs/                       # 滚动脱敏日志
│   └── trading.db                  # 全新 SQLite WAL 账本
├── crates/
│   ├── bot-domain/                 # 领域模型、强类型枚举、配置、DTO、统一错误码
│   ├── bot-core/                   # 纯同步量化内核（零 IO）：策略、指标、风控、单币回测
│   ├── bot-storage/                # SQLite Repository + Parquet 数据湖 + Vision ZIP + 迁移工具
│   ├── bot-bus/                    # BusAdapter trait + InMemoryBus + 可选 RedisBus
│   ├── bot-exchange/               # 限频器、Binance REST/WS(代理隧道)、BinanceBroker、PaperBroker
│   ├── bot-engine/                 # 拆解后的 TradingEngine 状态机、对账、健康、漂移监控
│   ├── bot-optimizer/              # Rayon WFA、评分门禁、LHS/TPE、Holdout 锁箱、AI Advisor、Chat Agent
│   └── bot-server/                 # Axum REST/SSE、WS Hub、任务调度、静态托管、主入口
└── tests/
    ├── fixtures/                   # 从原 Python 项目导出的黄金对拍数据
    └── golden_parity.rs            # Python ↔ Rust 端到端数值对拍测试
```

### 3.2 Crate 单向无环依赖拓扑

```mermaid
flowchart LR
    DOM["bot-domain"]
    CORE["bot-core"]
    BUS["bot-bus"]
    STOR["bot-storage"]
    EX["bot-exchange"]
    ENG["bot-engine"]
    OPT["bot-optimizer"]
    SRV["bot-server"]

    CORE --> DOM
    BUS --> DOM
    STOR --> DOM
    EX --> DOM
    EX --> STOR
    ENG --> DOM
    ENG --> CORE
    ENG --> BUS
    ENG --> STOR
    ENG --> EX
    OPT --> DOM
    OPT --> CORE
    OPT --> BUS
    OPT --> STOR
    OPT --> EX
    SRV --> DOM
    SRV --> CORE
    SRV --> BUS
    SRV --> STOR
    SRV --> EX
    SRV --> ENG
    SRV --> OPT
```

> **架构铁律**：`bot-core` 严禁依赖 `tokio`、`sqlx`、`reqwest`、`axum` 等任何 IO/异步 Crate，保持 100% 纯函数确定性，便于单元测试与黄金数值对拍。

### 3.3 核心第三方 Crate 选型矩阵

| 类别 | 原 Python 方案 | Rust 选型 | 关键理由 |
|---|---|---|---|
| 异步运行时 | `asyncio` | `tokio` (`full`) + `tokio-util` (`CancellationToken`) | 行业标准，稳定支持 Windows IOCP 与优雅停机 |
| CPU 并行计算 | `ProcessPoolExecutor` | `rayon` | 零拷贝数据并行，彻底解决 Windows `spawn` 开销 |
| HTTP / WS / SSE | FastAPI + Uvicorn | `axum` + `tower-http` (`cors`, `fs`, `trace`) | 原生 Extractor、SSE 流式响应、WebSocket 与静态托管 |
| 序列化契约 | Pydantic v2 (`CamelModel`) | `serde` + `serde_json` (`rename_all = "camelCase"`) | 编译期锁定前后端 JSON 字段与枚举 |
| 金融精确数值 | `decimal.Decimal` / `float` 混用 | `rust_decimal` + `rust_decimal_macros` | 定点十进制，兼容 SQLite `TEXT` 序列化 |
| SQLite 账本 | `aiosqlite` | `sqlx` (`runtime-tokio`, `sqlite`, `migrate`, `rust_decimal`) | 异步连接池、事务原子锁、编译/运行期 SQL 校验 |
| Parquet 数据湖 | `pyarrow` + `duckdb` | `arrow` + `parquet` + `zip` + `csv` + `fs2` | 原生直读直写 `YYYY-MM.parquet`，**零 DuckDB C++ 依赖** |
| HTTP 客户端 | `aiohttp` | `reqwest` (`rustls-tls`, `json`, `stream`, `socks`) | 原生 HTTP/SOCKS5 代理、连接池、SSE 流式拉取 |
| WebSocket 客户端 | `aiohttp` WS | `tokio-tungstenite` (`rustls-tls-webpki-roots`) + `tokio-socks` | 配合自研 HTTP CONNECT / SOCKS5 隧道穿透代理 |
| 加密签名与验签 | `hmac` + `hashlib` | `hmac` + `sha2` + `hex` | 币安 REST 签名与参数包 SHA256 校验 |
| 日志与可观测性 | `structlog` | `tracing` + `tracing-subscriber` + `tracing-appender` | 结构化 JSON/文本日志 + 全链路脱敏 Layer |
| 错误处理 | 自定义异常类 | `thiserror`（库 Crate）+ `anyhow`（入口层） | 强类型错误码枚举，禁止无上下文吞异常 |
| 时间与 ID | `datetime` + `uuid` | `chrono` + `uuid` (`v4`) | UTC 毫秒时间戳与 `clientOrderId` 生成 |

> **Workspace Lint 约束（`Cargo.toml`）**：开启 `[workspace.lints.clippy]`，`unwrap_used = "deny"`、`expect_used = "deny"`（测试模块允许），从编译期杜绝实盘路径因空值/异常直接 panic 崩进程。

---

## 4. 核心量化引擎与数值精度规范（`bot-core`）

### 4.1 数值精度分层契约

| 计算域 | 数值类型 | 说明 |
|---|---|---|
| 实盘/模拟盘下单价格、数量、步进/最小名义量化 | `rust_decimal::Decimal` | 按 `tickSize` / `stepSize` 向下取整（`floor_step`）与四舍五入（`round_tick`） |
| 持仓、保证金、手续费、资金费率结算、盈亏汇总 | `rust_decimal::Decimal` | 杜绝二进制浮点累计尾差，写库统一存 `TEXT` |
| 以损定仓（`calc_position_sizing`）与回撤守卫 | `rust_decimal::Decimal` | 与原 `core/risk.py` 公式严格逐项对齐 |
| 历史技术指标（EMA/Donchian/ATR/ADX/VolMA） | `f64` | 边界强制 `is_finite()` 校验，兼顾高速扫描 |
| 单币回测与多币种 WFA 热循环 | `f64` | 追求极致吞吐，关键出口校验 `is_finite()`，黄金对拍误差 `< 1e-8` |

### 4.2 核心风控公式（严格对齐 `core/risk.py`）

1. **以损定仓 `calc_position_sizing`**：
   - 输入：总净值 `equity`、入场价 `entry`、止损价 `stop_loss`、配置 `cfg`、可用保证金 `avail`（全 `Decimal`）。
   - 止损距离：`stop_dist = |entry - stop_loss| / entry`（要求 `> 0`）。
   - 风险预算：`risk_usdt = equity * (risk_per_trade_pct / 100)`。
   - 含滑点有效止损距离：`effective_stop_pct = stop_dist + 0.002`。
   - 名义上限计算：`raw_notional = risk_usdt / effective_stop_pct`；`cap_notional = equity * max_notional_equity_ratio`；`max_by_margin = (max(0, avail) / (1 / leverage + max(0, fee_rate))) * 0.999`；取三者最小值 `final_notional`。
   - 最小名义校验：`final_notional < 10 USDT` 直接拒绝。
   - 保证金占用：`margin_required = final_notional / leverage`。
2. **资金费率做空拦截阀 `check_funding_rate_filter`**：
   - 仅作用于 `SHORT` 且 `funding_rate` 有限时：
     - `funding_rate < -0.002`（`-0.20%`）：强拦截禁止做空；
     - `funding_rate < -0.001`（`-0.10%`）且 `0 <= next_funding_ms - now_ms < 60 min`：拦截做空。
3. **日内与历史峰值回撤熔断 `evaluate_drawdown_guards`**：
   - UTC 日切自动重置 `daily_start_equity`；
   - `daily_loss_pct >= daily_max_loss_pct` → 激活 `daily_breaker_active`（停止开新仓，不平存量仓）；
   - `drawdown_pct >= max_drawdown_pct` 且尚未停机 → 触发 `kill_switch_triggered`。
4. **开仓前置综合审批 `check_entry_risk`**：按序校验停机状态 → 日内熔断 → 止损冷却期（`{strategy_group}:{symbol}:{side}`）→ 单币禁重复/反向开仓 → 最大并发持仓上限 → 资金费率拦截 → 以损定仓。

### 4.3 策略模块精确规格

- **策略一 `s1_donchian`（顺势突破追踪）**：
  - `S1Params`（15 个参数）：`ema_period`、`dc_entry_period`、`dc_exit_period`、`atr_period`、`adx_period`、`adx_threshold`、`vol_ma_period`、`vol_multiplier`、`max_stretch_atr`、`init_sl_atr_mult`、`min_sl_pct`、`max_sl_pct`、`breakeven_r`、`trailing_atr_mult`、`cooldown_hours`。
  - 预热与执行：自动前推 210 根 K 线预热；仅使用已闭合 K 线产生信号，**次根开盘成交（`NEXT_BAR_OPEN`）**；同根 K 线多信号按 `ADX14` 降序排队；Donchian 通道采用 $O(N)$ 单调双端队列计算。
  - 止损与移损：初始止损 `init_sl_atr_mult * atr14`，百分比低于 `min_sl_pct` 时硬钳位，高于 `max_sl_pct` 时**直接弃单（HOLD）**；浮盈达 `breakeven_r = 1.5R` 时移损至 `entry * 1.0015`（多）/ `entry * 0.9985`（空）；非保本移损遵循 **0.2% 棘轮死区**，开仓当根不移损；仅止损平仓触发 `cooldown_hours`（默认 4h）同币同向冷却。
- **策略二 `s2a_squeeze_long` / `s2b_exhaustion_short`（主力资金异动）**：
  - `S2Params`（33 个参数）：涵盖 `atr_period`、`min_quote_volume_24h`，S2A（16 个参数：OI 15m/1h 增幅、涨幅区间、突破回看、主动买卖比、资金费率上限、SL ATR 倍数与上下限、追踪激活/回撤、OI 回落退出、4h 最大持仓与时间止损等），S2B（15 个参数：24h 涨幅阈值、滞涨/破位回看、跌幅区间、OI 降幅、主动买卖比上限、资金费率下限、SL 参数、分批止盈 `PARTIAL_CLOSE_50`、追踪参数、12h 最大持仓与冷却等）。
  - 必须对齐衍生品新鲜度校验（OI / TakerRatio / FundingRate 断流或过期则禁止开仓）。
- **单币回测修复基线**：彻底修复原 Python `enableDrawdownGuard=False` 时触发 `KeyError: 'daily_breaker_active'` 的缺陷（Rust 强类型 struct 天然根除），并补齐 S2 回测时间戳与 `eval_start_ts` 透传。

### 4.4 编译期策略源码切片（替代 Python `inspect.getsource`）

Rust 编译后无运行时源码反射。在 `bot-core` 的对应策略函数外围包裹统一标记注释（如 `// @AGENT_SECTION_BEGIN:s1_entry` / `// @AGENT_SECTION_END:s1_entry`），通过 `include_str!` 在编译期将源码嵌入二进制，并在运行时按白名单切片返回以下 8 个区段：

- `s1_spec`（参数规格与耦合盲区结构化说明）
- `s1_entry`
- `s1_exit`
- `s2a_entry`
- `s2b_entry`
- `position_exit`
- `risk_sizing`
- `portfolio_execution`

> 配套单元测试：校验全部 8 个区段标记成对存在且非空，防止重构移动函数时静默失效。

---

## 5. 数据存储与迁移策略（`bot-storage`）

### 5.1 Parquet 行情数据湖 100% 兼容规范

直接复用原 `Auto-Trading-Bot/data/market/` 下 **412 个 `.parquet` 文件（24 MB）**，无需重新下载历史行情，也确保 Python 与 Rust 回测输入 100% 同源。

| 数据集 | 目录分区规则 | Arrow 列 Schema（严格一致） |
|---|---|---|
| 永续合约 K 线 | `klines_futures/{SYMBOL}/{INTERVAL}/YYYY-MM.parquet` | `ts: Int64`, `open/high/low/close/volume: Float64` |
| 资金费率 | `funding_rate/{SYMBOL}/YYYY-MM.parquet` | `ts: Int64`, `rate: Float64` |
| 5m 持仓量 (OI) | `open_interest_5m/{SYMBOL}/YYYY-MM.parquet` | `ts: Int64`, `value: Float64` |
| 5m 主动买卖比 | `taker_ratio_5m/{SYMBOL}/YYYY-MM.parquet` | `ts: Int64`, `ratio: Float64` |

- **读取策略**：按起止时间戳解析涉及的 `YYYY-MM.parquet` 文件列表进行分区裁剪，使用 `parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder` 过滤 `ts >= start_ms && ts <= end_ms` 并按 `ts` 升序去重。
- **写入策略**：与原版一样按月合并写回，进程内使用 `DashMap`/`Mutex` 分文件锁，跨进程叠加 `fs2` 文件锁（`.YYYY-MM.lock`），先写临时文件再执行原子 `rename`，防止断电损坏历史分片。
- **Binance Vision 归档同步**：复用 `https://data.binance.vision/data/futures/um/daily/metrics` 异步拉取 ZIP 包，使用 `zip` + `csv` crate 兼容解析有/无表头历史格式（提取 `sum_open_interest_value` 与 `sum_taker_long_short_vol_ratio`）。

### 5.2 SQLite WAL 账本全新 Schema（26 张表全清单与升级）

统一连接参数：`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;`。

| 业务分组 | 表名（共 26 张） | 较原库的核心升级点 |
|---|---|---|
| **核心交易与状态（8 张）** | `kv_state`, `orders`, `fills`, `closed_pnl`, `funding_fees`, `transfers`, `equity_snapshots`, `positions` | ① `orders`、`fills`、`closed_pnl`、`funding_fees`、`transfers`、`equity_snapshots` 的所有价格/数量/金额/手续费/盈亏/净值列由 `REAL` **统一升级为 `TEXT`（精确存 `Decimal`）**，与 `positions` 对齐；② `orders` 原生包含 `signal_price`、`sl_price`、`tp_price`、`meta_json`；③ `fills` 增加 `(mode, exchange_trade_id)` 局部唯一索引防部分成交重复记账；④ 补齐 `(mode, ts_ms)` / `(mode, close_ts_ms)` / `(mode, symbol)` 复合索引 |
| **运行与配置（4 张）** | `logs`, `bot_settings`, `settings_audit_log`, `backtest_runs` | `logs` 增加 `ts_ms` 索引；`bot_settings` 强制单行约束 `CHECK (id = 1)` 作为运行态单一事实源 |
| **自选管理（4 张）** | `watchlist_groups`, `watchlist_group_items`, `watchlist_items`, `watchlist_tags` | 保持主键与排序语义不变，开启外键级联清理孤儿关联 |
| **优化与参数包（8 张）** | `opt_sessions`, `opt_rounds`, `opt_trials`, `opt_wfa_folds`, `opt_trades`, `opt_ai_decisions`, `opt_holdout_audits`, `strategy_profiles` | ① `opt_holdout_audits.status` 明确状态机约束：`SEALED` → `UNSEALING` → `CONSUMED` / `CONSUMED_ERROR`（严禁回滚 `SEALED`）；② 补齐 `session_id`、`trial_id` 索引消除全表扫描；③ `strategy_profiles` 增加激活唯一性保护 |
| **AI 对话（2 张）** | `agent_chat_threads`, `agent_chat_messages` | 原生包含 `metadata_json`，支持 `thread_id` 外键级联删除 |

### 5.3 历史数据一次性导入工具（可选子命令）

不让 Rust 运行时业务代码背负旧库 `REAL`/`TEXT` 混合兼容包袱，而在 `bot-server`（或独立 CLI）提供一次性迁移子命令：

```powershell
rs-bot migrate-legacy --from "D:\Code\Github\Auto-Trading-Bot\data\trading.db" --to ".\data\trading.db"
```

- 按需选择迁移范围（`--scope config,watchlist` 或 `--scope all`）。
- 迁移过程中将旧库 `REAL` 浮点数值格式化为归一化 `Decimal TEXT`（去除 `1e-5` 科学计数法与多余尾零），跳过/修正脏数据并输出迁移核对报告。

---

## 6. 交易所接入、风控闭环与状态机设计（`bot-exchange` + `bot-engine`）

### 6.1 Binance API 全量端点清单（沿用原版已验证接口）

| 类别 | 方法 | 路径 | 用途说明 |
|---|---|---|---|
| **公开 REST** | `GET` | `/fapi/v1/time` | 服务器时间校准与 RTT 测速 |
| **公开 REST** | `GET` | `/fapi/v1/exchangeInfo` / `/api/v3/exchangeInfo` | 合约/现货交易规则（`tickSize`/`stepSize`/`MIN_NOTIONAL`） |
| **公开 REST** | `GET` | `/fapi/v1/klines` / `/api/v3/klines` | 合约/现货 K 线历史拉取 |
| **公开 REST** | `GET` | `/fapi/v1/ticker/24hr` / `/api/v3/ticker/24hr` | 24h 行情快照与成交额筛选 |
| **公开 REST** | `GET` | `/futures/data/openInterestHist` | 历史持仓量分页补齐 |
| **公开 REST** | `GET` | `/futures/data/takerlongshortRatio` | 主动买卖比历史补齐 |
| **公开 REST** | `GET` | `/fapi/v1/premiumIndex` / `/fapi/v1/fundingRate` | 标记价格、实时与历史资金费率 |
| **私有签名 REST** | `GET` | `/fapi/v2/balance` / `/fapi/v2/account` / `/fapi/v2/positionRisk` | 余额、账户总览与持仓风险快照 |
| **私有签名 REST** | `POST` | `/fapi/v1/positionSide/dual` | 强制单向持仓模式（`dualSidePosition=false`） |
| **私有签名 REST** | `POST` | `/fapi/v1/marginType` / `/fapi/v1/leverage` | 逐仓模式与杠杆设置 |
| **私有签名 REST** | `POST`/`DELETE`/`GET` | `/fapi/v1/order`, `/fapi/v1/openOrders`, `/fapi/v1/allOpenOrders` | 普通市价/限价单管理与撤销 |
| **2026 Algo 条件单** | `POST`/`DELETE`/`GET` | `/fapi/v1/algoOrder`, `/fapi/v1/openAlgoOrders`, `/fapi/v1/algoOpenOrders` | 止损/止盈条件单（与普通委托严格分离） |
| **私有流票据** | `POST`/`PUT`/`DELETE` | `/fapi/v1/listenKey` | `UserDataWS` 建连、保活与销毁 |

**WebSocket 接入地址**：
- 现货公开流：`wss://stream.binance.com:9443/stream?streams=`
- 合约公开流（主网）：`wss://fstream.binance.com/market/stream?streams=`
- 合约公开流（测试网）：`wss://stream.binancefuture.com/stream?streams=`
- 合约私有流（主网）：`wss://fstream.binance.com/private/ws/{listenKey}`
- 合约私有流（测试网）：`wss://stream.binancefuture.com/ws/{listenKey}`

### 6.2 WebSocket 代理隧道专项设计

`reqwest` 原生支持 `BINANCE_PROXY`/`HTTPS_PROXY`，但 **`tokio-tungstenite` 默认不读取系统或环境变量代理**。在 `bot-exchange` 中单独封装 `ProxyConnector`：

1. 解析代理 URL（优先 `BINANCE_PROXY`，回退 `HTTPS_PROXY` / `HTTP_PROXY`）：
   - `http://` / `https://`：建立 TCP 连接 → 发送 `CONNECT host:port HTTP/1.1` 握手并校验 `200`（支持 Basic Auth）；
   - `socks5://` / `socks5h://`：调用 `tokio_socks::tcp::Socks5Stream::connect`；
   - 无代理：直接 `TcpStream::connect`。
2. 在建立好的底层流上叠加 `tokio_rustls::TlsConnector`（使用 `webpki-roots` 根证书，免 OpenSSL 依赖）；
3. 移交 `tokio_tungstenite::client_async` 完成 WebSocket 升级与 ping/pong 保活心跳；
4. 实现断线指数退避重连与动态 `SUBSCRIBE` / `UNSUBSCRIBE` 重放。

### 6.3 必须根治的实盘安全铁律（前置修复原审计 P0）

| 铁律编号 | 原审计缺陷 | Rust 架构根治方案 |
|---|---|---|
| **S-01** | `PUT /settings {"config":{"mode":"LIVE"}}` 绕过三重守卫；`.env` 反向覆盖 `os.environ` | 统一提取目标模式 `target_mode`（禁止嵌套字段绕过），强制校验 `confirmLiveText == "LIVE"` + 非空主网密钥 + 当前空仓，同步落盘 `RUN_MODE`；环境变量优先级严格固定为 `进程环境变量 > .env > 默认值`（指定 `BOT_DATA_DIR` 时隔离 `.env` 路径） |
| **S-02** | 0 净值毛刺经 5s 缓存连计 3 次 Strike，2s 误触发 Kill Switch 全平 | 检测到 `cur_equity <= 0` 且存在持仓或历史峰值 `> 0` 时，必须先 `invalidate_cache()` 并间隔 `1s` 执行 `force=true` 强制刷新；仅统计真实独立 REST 响应；存在持仓却 `equity == 0` 判定为数据异常仅发 `CRITICAL` 告警，拒触发砸盘全平 |
| **S-03** | 实盘 `LIMIT` 单成交零保护单、部分成交漏记数量/手续费、仅设 `tp_price` 跳过挂单 | `orders` 表原生持久化 `sl_price`/`tp_price`；私有流 `ORDER_TRADE_UPDATE` 移除整单屏蔽集合，改为 `(mode, exchange_trade_id)` 数据库唯一约束去重 + `cum_qty` 增量对账；每次成交增长按最新持仓总量幂等维护保护单；`sl_price` 或 `tp_price` 任一非空均调用 `set_protection_orders` |
| **S-04** | Algo 保护单复用 `clientAlgoId` 超时重试遇 `-4116` 未反查，误触发紧急市价平仓 | `set_protection_orders` 提交遇超时/重复 `clientAlgoId` 错误时，先调 `GET /fapi/v1/openAlgoOrders` 核实；若已生效则提取 `algoId` 直接视作成功，仅确认未挂单时才继续重试 |
| **S-05** | 热切模式遗漏迁移 `drift_monitor.mode`，冷启动先建 Broker 后读 SQLite | 以 SQLite `bot_settings` 为启动与运行单一事实源；热切模式时原子停止旧任务并统一重建 `rest`、`broker`、`market_ws`、`user_data_ws`、`reconciler`、`health_monitor`、`drift_monitor`，重新加载激活的 S1 参数包与基线 |
| **S-06** | `PaperBroker` 误处理 `reduce_only` 反向或限价单 | 严格校验 `reduce_only` 方向必须与持仓反向，`LIMIT` 单进入挂单队列等待价格触达撮合，撮合时复用开仓风控/熔断守卫 |
| **S-07** | 日志脱敏遗漏且未覆盖错误堆栈 | 自定义 `tracing` 脱敏 `Layer`，在最终格式化输出前统一脱敏 `Bearer`、`sk-`、`access_token`、API Key/Secret、Telegram Bot Token 与 URL 凭据 |

### 6.4 `TradingEngine` 模块拆分与控制指令表

将原 2,007 行单体拆解为职责单一的子模块：

- `engine_core.rs`：主循环编排、启停生命周期、热切模式重建
- `market_state.rs`：内存行情缓存、MarkPrice / FundingRate / K 线闭合窗口
- `strategy_scanner.rs`：S1/S2A/S2B 并发扫描、多信号 `ADX14` 排序、冷却期管理
- `order_coordinator.rs`：`entry_lock` 开仓临界区、手工/策略下单、部分成交增量补挂保护单
- `risk_monitor.rs`：1s 周期净值监测、0 净值强制复验、Kill Switch 执行
- `command_handler.rs`：分发全部 **12 个内部控制指令**
- `reconciler.rs`：定期交易所持仓/挂单/Algo 条件单对账自愈
- `health_monitor.rs`：币安 RTT、时钟偏移（`clockDriftMs`）与各 WS 活性判定
- `drift_monitor.rs`：实盘 vs OOS 基线三级漂移监控（L1 预警 / L2 降仓 `0.5x` / L3 停策略 `0x`）与滑点计算修复
- `notifier.rs`：Webhook 异步告警投递

**内部控制指令清单（`BotCommand` 强类型枚举）**：

`PLACE_ORDER`、`CANCEL_ORDER`、`CANCEL_ALL_ORDERS`、`CLOSE_POSITION`、`UPDATE_TP_SL`、`STRATEGY_CONTROL`（START / PAUSE / KILL_ALL / RESUME_HALT / SCAN_ONCE）、`UPDATE_SETTINGS`、`UPDATE_WATCHLIST`、`SUBSCRIBE_CHANNEL`、`UNSUBSCRIBE_CHANNEL`、`ACTIVATE_PROFILE`、`RESET_DRIFT`。

---

## 7. 防过拟合优化器与 AI Agent 架构（`bot-optimizer`）

### 7.1 Rayon 并行 WFA 组合仿真

- 在优化启动时统一预计算并冻结 `Arc<SymbolIndicatorCache>`（各币种 K 线、时间索引、Market Regime 标签、排序后资金费率、Donchian/EMA/ATR/ADX 缓存）。
- `rayon::par_iter()` 并行评估每个候选参数及其邻域点，支持 **双熔断模式完整对比**（`crossFoldHalt` 模拟实盘跨折熔断 vs `perFoldIndependent` 分折独立评估）。
- 完整成本与撮合模型：多币种共享保证金池、`NEXT_BAR_OPEN` 成交、同根 K 线按 `ADX14` 降序排队、最多 3 并发仓、`feeRate = max(0.0005, runtime.fee_rate)`、`slippageRate = max(0.0010, runtime.slippage_rate)`、资金费率与逐仓强平价计算。

### 7.2 三层评分、高原综合分与硬门禁

1. **硬门禁过滤（基础 9 项指标校验 + 扩展准入门禁共 12 项）**：
   - OOS 成交笔数 `>= min_oos_trades`（默认 80）
   - OOS 期望统计显著性 `tStat >= 1.50`
   - 盈利 Fold 占比 `>= 60%`
   - OOS 最大回撤 `<= 18.0%`
   - 正收益币种占比 `>= 60%`
   - 单币最大盈利贡献 `<= 40%`
   - 2x 滑点压测收益 `> 0` 且 `PF >= 1.05`
   - 剔除前 5% 暴利单后收益 `> 0` 且 `PF >= 1.05`
   - WFA 样本外效率比 `oos_ann / max(is_ann, 1.0) >= 0.45`
   - 叠加高原正期望率、回撤通过率与盲测/推广门禁构成完整 12 项防过拟合准入体系。
2. **单点稳健效用函数 `U(theta)`**：融合 Calmar（35%）、Sortino（25%）、PF（20%）与压力测试（20%），扣减回撤、IS/OOS 衰减、单币集中度与样本量惩罚。
3. **高原综合分 `J`**：
   ```text
   J = 0.30 * center + 0.45 * neighborMean + 0.25 * neighborQ20 - 0.50 * max(0, center - neighborMean)
   ```
   同步独立拆分输出 `neighborProfitableRatio`（纯正收益占比）与 `neighborDdPassRatio`（回撤 `<= 20%` 占比），避免误判边缘参数。

### 7.3 参数搜索与 Holdout 盲测锁箱铁律

- **4 维 S1 可调参数白名单**（其余 11 个参数与硬风控红线锁死）：
  - `dc_entry_period`（int，12~48，步长 2，默认 20）
  - `adx_threshold`（float，14.0~32.0，步长 2.0，默认 20.0）
  - `init_sl_atr_mult`（float，1.5~3.5，步长 0.25，默认 2.0）
  - `trailing_atr_mult`（float，1.8~4.5，步长 0.25，默认 2.5）
- **纯 Rust 确定性采样器**：默认实现分层拉丁超立方（LHS）+ 轻量多元 TPE 采样器（固定确定性种子，同数据指纹可复现），彻底移除对 Python `optuna` 的依赖。
- **Holdout 盲测锁箱 3 条红线（根治原审计 P0-06）**：
  1. **对称重叠率拦截**：`overlap = inter / max(1, min(span_a, span_b))`；只要新旧盲测覆盖率 `> 50%` 立即拒绝，封堵“拉长回溯期 100% 绕过”。同数据指纹存在非失败会话时拒绝覆盖建封。
  2. **零 1-bar 边界泄露**：DEV 数据集严格过滤 `ts + step_ms <= dev_end_ms`（即 `ts < dev_end_ms`），与 `eval_start_ms = dev_end_ms` 实现物理零重叠；WFA 折边界严格半开区间无重复 bar。
  3. **SQLite 原子占锁解封**：在读取任何 Holdout K 线前，先执行原子更新：
     ```sql
     UPDATE opt_holdout_audits
     SET status = 'UNSEALING', unsealed_at_ms = ?
     WHERE dataset_fingerprint = ? AND status = 'SEALED';
     ```
     若 `rows_affected == 0` 立即返回 `403 HOLDOUT_VAULT_LOCKED`；正常完成置为 `CONSUMED`，途中异常置为 `CONSUMED_ERROR`，**严禁回滚为 `SEALED`**。

### 7.4 AI Advisor 与全局只读 Chat Agent

- 均通过配置好代理与超时的 `reqwest` 客户端调用 OpenAI-compatible `/chat/completions`，并修正原版忽略代理与异常信息直透前端的问题。
- **`AIOptimizerAdvisor`**：携带 `strategySpec`（含锁死参数耦合盲区），通过受限只读工具下钻分析，输出严格 JSON 决策（`REFINE_SEARCH_SPACE` / `STOP_AND_PROMOTE` / `STOP_NO_EDGE`）。经 `HypothesisValidator` 6 重校验回查 SQLite（误差 `> 5%` 或编造 `trade_id` 直接拒单重试）。
- **`QuantChatAgent`**：严格只读与 Human-in-the-Loop（不下单、不改风控、不解封 `SEALED` 盲测、提案不自动启动）。保留全部 **8 个工具**：
  1. `get_system_config_and_params`
  2. `list_optimizer_sessions`
  3. `get_optimizer_session_audit`
  4. `get_session_worst_trades`
  5. `get_profiles_and_drift_status`
  6. `list_recent_backtests`
  7. `get_strategy_implementation`（读取 `bot-core` 编译期嵌入切片）
  8. `propose_optimizer_run`（仅生成待确认提案卡片）
- **安全边界**：请求 `context` 按白名单过滤并限长（总字节 `<= 1024B`），防止 prompt 注入；SSE 流式响应使用 `bytes` → UTF-8 增量安全解码器，根治跨 TCP 包拆汉字乱码；前端断开时立刻 `drop` 上游响应流并保存 `truncated = true`。

---

## 8. 前后端契约零破坏规范（`bot-server` + `frontend`）

### 8.1 完整 REST API 映射清单（共 44 个端点）

#### 基础路由 `/api/v1`（25 个）

| 方法 | 路径 | 职责 |
|---|---|---|
| `GET` | `/system/health` | 系统健康态、运行模式、RTT、时钟偏移、引擎心跳与 WS 状态 |
| `GET` | `/market/klines` | 查询实时/历史 K 线 |
| `GET` | `/market/symbols` | 获取现货/永续交易对元数据与 24h 成交额 |
| `POST` | `/market/sync-s2-archive` | 异步触发 Binance Vision S2 历史衍生品归档同步 |
| `GET` / `PUT` | `/watchlist` | 查询 / 保存自选币种、分组与标签并同步引擎订阅 |
| `GET` | `/trading/snapshot` | 获取账户净值、持仓、委托、策略状态与熔断快照 |
| `POST` / `DELETE` | `/trading/orders` | 手动下单 / 撤销全部委托 |
| `DELETE` | `/trading/orders/{order_id}` | 撤销指定委托 |
| `POST` | `/trading/positions/close` | 单币平仓或一键全平 |
| `POST` | `/trading/positions/protection` | 更新持仓止损/止盈保护单 |
| `POST` | `/strategy/control` | 启动 / 暂停 / 触发 Kill Switch / 解除熔断 / 立即扫描 |
| `GET` | `/backtest/strategies` | 返回支持回测的策略元信息与参数默认规格 |
| `POST` | `/backtest/run` | 提交单币回测任务（支持异步事件进度推送） |
| `POST` | `/backtest/cancel/{job_id}` | 通过 `AtomicBool` 毫秒级取消在途回测 |
| `GET` | `/backtest/history` | 获取历史回测列表 |
| `GET` | `/backtest/history/{run_id}` | 获取指定回测完整结果 |
| `GET` | `/records/summary` | 获取账本盈亏汇总（精确 `Decimal` 计算） |
| `GET` | `/records/list` | 分页查询委托/成交/平仓盈亏/资费/划转/日志 |
| `GET` / `PUT` | `/settings` | 查询（密钥掩码）/ 保存配置（强制实盘三重守卫） |
| `GET` | `/settings/audit` | 查询配置变更审计日志 |
| `POST` | `/settings/test-connection` | 测试币安 REST/密钥连通性与时差 |
| `POST` | `/settings/test-llm` | 测试优化器/对话 LLM 连通性 |

#### 优化器路由 `/api/v1/optimizer`（11 个）

| 方法 | 路径 | 职责 |
|---|---|---|
| `GET` | `/meta` | 优化器能力、参数规格、当前激活参数与锁死红线 |
| `GET` / `POST` | `/sessions` | 列表查询 / 创建并启动异步优化会话 |
| `GET` / `DELETE` | `/sessions/{session_id}` | 查询会话详情（含实时进度）/ 安全删除会话 |
| `POST` | `/sessions/{session_id}/cancel` | 协作取消优化会话 |
| `POST` | `/sessions/{session_id}/unseal-holdout` | 原子占锁并一次性解封盲测评估 |
| `GET` | `/profiles` | 列出已生成策略参数包 |
| `POST` | `/profiles/{profile_id}/activate` | 校验 SHA256 与空仓条件后激活参数包并通知引擎 |
| `GET` | `/drift` | 查询实盘退化监控状态 |
| `POST` | `/drift/reset` | 人工重置退化监控状态 |

#### Agent 路由 `/api/v1/agent`（8 个）

| 方法 | 路径 | 职责 |
|---|---|---|
| `GET` / `POST` | `/threads` | 列出 / 新建对话线程 |
| `PATCH` / `DELETE` | `/threads/{thread_id}` | 重命名或更新上下文 / 删除对话线程 |
| `POST` | `/threads/{thread_id}/link-session` | 将优化会话关联到对话线程并按需追加摘要卡 |
| `GET` | `/threads/{thread_id}/messages` | 拉取线程历史消息 |
| `POST` | `/chat` | 非流式只读审计对话 |
| `POST` | `/chat/stream` | SSE 流式只读审计对话 |

### 8.2 统一错误响应规范

全局定义 `AppError` 实现 Axum `IntoResponse`，所有错误响应（包括参数反序列化失败的 HTTP `422`）统一转换为原前端约定的 JSON 结构：

```json
{
  "code": "INVALID_OPTIMIZER_PARAMS",
  "message": "面向用户的中文错误提示",
  "detail": {}
}
```

> 严格禁止在 `message`/`detail` 中直透未脱敏的底层堆栈、代理地址凭据或 API Key。

### 8.3 WebSocket `/ws` 协议与双优先级背压队列

- **上行消息**：`PING`、`SUBSCRIBE`、`UNSUBSCRIBE`（频道支持 `account`、`logs`、`backtest`、`optimizer`、`kline:{market}:{symbol}:{interval}`、`ticker:{market}:{symbol}`，兼容无 `market` 前缀的旧格式默认 `futures`）。
- **下行消息**：`PONG`（含 `engineAlive` 与 `healthStatus`，以 10s 心跳超时判定）、`ACCOUNT_UPDATE`、`TICKER_UPDATE`（10Hz 聚合节流）、`KLINE_UPDATE`、`STRATEGY_LOG`、`RISK_ALERT`、`BACKTEST_PROGRESS`、`OPTIMIZER_PROGRESS`。
- **双优先级有界队列（根治原审计 P0-05）**：
  - 每个连接独立持有 `priority_queue`（容量 256：`PONG`/`ACCOUNT_UPDATE`/`RISK_ALERT`/`BACKTEST_PROGRESS`/`OPTIMIZER_PROGRESS`）与 `market_queue`（容量 256：`KLINE_UPDATE`/`TICKER_UPDATE`）。
  - 写协程每次循环**严格优先排空 `priority_queue`**，再消费 `market_queue`；`market_queue` 满时丢旧保新，`priority_queue` 满时优先淘汰旧的 `ACCOUNT_UPDATE` 或断开极度卡死客户端，**绝不静默丢弃 `RISK_ALERT` 与 `PONG`**。
  - 保留 30s 延迟退订机制，避免前端短暂切页反复重连币安流。

### 8.4 SSE `/api/v1/agent/chat/stream` 事件规范

严格保持标准 `event: {name}\ndata: {json}\n\n` 帧格式，覆盖全部 **8 种事件**：

`meta`、`reasoning_delta`、`delta`、`tool_start`、`tool_end`、`proposal`、`error`、`done`。

响应头固定包含：`Cache-Control: no-cache`、`Connection: keep-alive`、`X-Accel-Buffering: no`。

### 8.5 前端复用与单二进制托管

- 直接将 `Auto-Trading-Bot/frontend` 复制至 `RSAuto-Trading-Bot/frontend`（仅修复原审计已记录的构建阻断项即可，不做无关 UI 改写）。
- **开发态**：Vite 开发服务器（`127.0.0.1:5173`）代理 `/api` 与 `/ws` 到 Rust 后端 `127.0.0.1:8000`，热更新体验不变。
- **生产态**：`bot-server` 使用 `tower-http::services::ServeDir` 托管 `frontend/dist` 并配置 SPA `index.html` fallback，部署时只需分发 **1 个 `.exe` + `frontend/dist`（或 `rust-embed` 打进单文件）**。

---

## 9. 分阶段实施里程碑与工期规划（Phase 0 ~ Phase 5）

总预计工期（单人全职）：**5.5 ~ 8 周**。遵循“先内核与数据对拍，再执行与引擎，最后接网关与优化器”的增量可运行顺序。

| 阶段 | 预计工期 | 涉及 Crate / 目录 | 核心交付任务 | 硬性退出门禁（DoD） |
|---|---:|---|---|---|
| **Phase 0：环境与黄金基线冻结** | 2~3 天 | Workspace 骨架、`frontend/`、`tests/fixtures/` | ① 安装 Windows Rust 工具链；② 初始化 8 Crate Workspace 与统一 lint；③ 复制 `frontend/`；④ 从原 Python 项目截取真实 Parquet 行情并导出 S1/S2 单币回测、多币种 WFA 与 REST/WS 响应黄金样例 | `cargo check --workspace` 零报错；黄金基线 JSON 与行情切片就绪 |
| **Phase 1：领域、内核与数据层** | 1~1.5 周 | `bot-domain`、`bot-core`、`bot-storage` | ① 实现 `BotConfig`/`EnvSettings`/DTO/错误码；② 完整实现 S1/S2 指标、策略、风控（`Decimal`）、单币回测与 `include_str!` 切片；③ 实现 SQLite 26 表迁移与 Parquet 读写/Vision ZIP 同步 | 同批黄金数据跑单币回测：**成交笔数 100% 一致、时间戳 0 偏差、价格/净值误差 `< 1e-8`**；成功直读原 `data/market/` 412 个文件 |
| **Phase 2：交易所流与交易引擎** | 1.5~2 周 | `bot-bus`、`bot-exchange`、`bot-engine` | ① `InMemoryBus` 高低优隔离；② `BinanceRestClient` + 权重限频器；③ `ProxyConnector` + `MarketWS`/`UserDataWS`；④ `PaperBroker` 与 `BinanceBroker`（2026 Algo 单 + 超时反查）；⑤ 拆解后的 `TradingEngine`、对账、健康、漂移监控与 Webhook | `PAPER` 连真实公开行情连续运行 24h 内存平稳；`TESTNET` 通过市价/限价、部分成交补挂保护单、无空窗移损、Kill Switch 与重启对账 |
| **Phase 3：Axum 网关与前端联调** | 1 周 | `bot-server`、`frontend/` | ① 实现 25 个基础 REST 路由与统一错误体（含 422 归一化）；② 实现双优先级 WS Hub（10Hz Ticker + 30s 延迟退订）；③ 接入 Rayon 异步回测任务与协作取消；④ 联调原 `frontend/` | **前端零契约改动**，盘面 / 回测 / 账本 / 设置四大页面端到端全通 |
| **Phase 4：优化器与 AI Agent** | 1.5~2 周 | `bot-optimizer`、`bot-server` | ① 实现 Rayon 并行 WFA + 双熔断对比 + 高原分 `J` + 12 项硬门禁；② 实现确定性 LHS/TPE 采样；③ Holdout 锁箱（对称重叠 + 原子占锁 + 零 1-bar 泄露）；④ SHA256 参数包、AI Advisor（6 重证据校验）、Chat Agent（8 工具 + SSE 流式）及剩余 19 个路由 | 优化器 WFA 指标与黄金基线一致，耗时较 Python 大幅下降；优化工作台与 AI 三栏流式对话全链路跑通 |
| **Phase 5：安全回归与上线切换** | 3~5 天 | 全 Workspace、`migrate-legacy` | ① 编写全部高危缺陷回归测试；② 压测并发 WS/回测/内存峰值；③ 按需提供 `migrate-legacy` 旧库导入工具；④ `TESTNET` 连续稳定演练后小资金 `LIVE` 灰度观察 | `clippy -- -D warnings` 与 `cargo test --workspace` 全绿；无 `.unwrap()` 实盘残留；通过上线检查表 |

---

## 10. 数值对拍与质量门禁体系

### 10.1 Python ↔ Rust 黄金数值对拍标准

| 对拍对象 | 对拍维度 | 允许误差阈值 |
|---|---|---|
| S1 / S2A / S2B 指标（EMA/DC/ATR/ADX） | 预热期后每根闭合 K 线值 | 绝对/相对误差 `< 1e-9` |
| `calc_position_sizing` / 熔断守卫 | 边界、杠杆、手续费、极端负费率样本 | `Decimal` 精确相等（误差 `0`） |
| 单币回测（S1 1h/4h、S2 5m） | 成交笔数、开平仓时间戳、方向、原因 | **100% 严格相等** |
| 单币回测资金字段 | 开平仓价、手续费、滑点、逐根净值曲线 | 相对误差 `< 1e-8` |
| 多币种 WFA 组合仿真 | Fold 边界、跨折结转、`oosMetrics`、`stress`、硬门禁判定 | 判定结论 **100% 一致**，指标误差 `< 1e-6` |

### 10.2 静态与工程质量门禁

```powershell
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

> 可选补充：`cargo deny check` 检查依赖许可证与已知漏洞。

### 10.3 历史高危缺陷专项回归测试矩阵

1. **实盘模式三重守卫**：验证 `PUT /settings` 无论通过顶层 `mode` 还是嵌套 `config.mode` 切 `LIVE`，在无确认词/无密钥/有持仓三种场景下均返回 `400`。
2. **环境变量优先级**：验证进程环境变量 `RUN_MODE=TESTNET` + `.env` 为 `PAPER` 时，最终加载结果必须为 `TESTNET`。
3. **0 净值毛刺拦截**：Mock REST 返回瞬时 `0` 净值且存在持仓，连续触发 3 次 1s 监控后验证每次均 `force=true` 强制刷新且**不误触发 Kill Switch 全平**。
4. **限价单与部分成交全量保护**：模拟 `LIMIT` 成交与 `MARKET` 分两笔 50%/50% 成交，验证 `fills` 无漏记、保护单按 100% 最新持仓总量补齐；仅设 `tp_price` 也能正常挂止盈。
5. **Algo 保护单超时反查**：Mock `POST /fapi/v1/algoOrder` 第 1 次超时但服务端实际挂单成功，验证后续先查 `openAlgoOrders` 并复用 `algoId`，**紧急平仓调用次数为 0**。
6. **WS 满队列不丢风控告警**：填满 256 条 `TICKER_UPDATE` 后投递 `RISK_ALERT` 与 `PONG`，验证高优消息优先且完整送达客户端。
7. **盲测锁箱防御**：① 6m 已消费 → 24m 新建会话验证对称重叠率 `> 50%` 被拦截；② 并发双请求 `unseal-holdout` 验证仅 1 个进入仿真；③ 验证 DEV 严格不包含开盘于 `dev_end_ms` 的 K 线。
8. **热切模式组件全迁移**：`PAPER` → `LIVE` 后验证 `drift_monitor.mode == "LIVE"` 且不再读取模拟盘亏损历史。
9. **SSE UTF-8 跨块拆字节**：将中文多字节字符拆成单字节流分块推送，验证前端收到的文本无替换符或吞字。
10. **日志全量脱敏**：向 `tracing` 写入含 `Bearer`、`sk-`、API Secret 与异常错误链的事件，断言落盘日志文件中无明文凭据。

---

## 11. 关键技术风险与规避清单

| 风险项 | 影响等级 | 具体工程规避措施 |
|---|---|---|
| **Windows 下 WS 代理穿透失败** | 高 | Phase 2 最优先验证 `ProxyConnector`（HTTP CONNECT + SOCKS5 + `rustls`），编写本地代理环回单测后再接币安真实流 |
| **SQLite 并发写锁（`SQLITE_BUSY`）** | 中~高 | 启用 WAL + `busy_timeout=5000`；保持写事务短小精悍，严禁在事务持有期间发起任何 HTTP/WS/LLM 远程调用 |
| **Parquet Schema 细微失配** | 中 | 严格锁定 `Int64`/`Float64` 类型与列名；Phase 1 直接拿原 `data/market/` 全量 412 个文件跑只读兼容性集成测试 |
| **Rayon 并行优化内存峰值** | 中 | 行情与指标缓存以只读 `Arc` 共享，单次试验仅返回汇总结构体；非 Top 候选启用 `lightweight=true` 丢弃完整逐笔数组与长净值曲线；信号量限制同时最多 1 个优化会话 |
| **状态机所有权与借用冲突** | 中 | 严禁把 `TradingEngine` 写成单一巨型 `Arc<Mutex<BigStruct>>`；按子域拆分为独立 Actor 或细粒度消息通道（`mpsc` + `oneshot`） |
| **`include_str!` 源码切片过期** | 低~中 | 通过成对注释标记切片 + 编译/单元测试断言 8 个白名单区段全部存在且非空 |
| **LLM 流式 Tool Calling 厂商差异** | 中 | 对不同 OpenAI-compatible 供应商（如 DeepSeek 等）做好 `delta.tool_calls` 分片索引拼接、缺失 `reasoning_content` 兼容与非 2xx 错误体友好提示 |

---

## 12. 附录：Windows 环境初始化快速指南

> 当前环境尚未检测到 `rustc` / `cargo`，启动 Phase 0 前可按以下步骤安装（Windows MSVC 工具链）：

1. **前置条件**：确保已安装 **Visual Studio Build Tools 2022**（勾选「使用 C++ 的桌面开发」工作负载，含 MSVC 与 Windows SDK）。
2. **可选国内镜像环境变量（PowerShell，当前会话或写入用户环境变量）**：
   ```powershell
   $env:RUSTUP_DIST_SERVER = "https://rsproxy.cn"
   $env:RUSTUP_UPDATE_ROOT = "https://rsproxy.cn/rustup"
   ```
3. **下载并运行 `rustup-init.exe`**（或使用 `winget install Rustlang.Rustup`），默认选择 `x86_64-pc-windows-msvc` 工具链，随后安装组件：
   ```powershell
   rustup component add clippy rustfmt
   ```
4. **验证安装**：
   ```powershell
   rustc --version
   cargo --version
   cargo clippy --version
   ```
5. **可选 crates.io 稀疏索引镜像**（写入 `RSAuto-Trading-Bot\.cargo\config.toml`）：
   ```toml
   [source.crates-io]
   replace-with = "rsproxy-sparse"

   [source.rsproxy-sparse]
   registry = "sparse+https://rsproxy.cn/index/"

   [net]
   git-fetch-with-cli = true
   ```

---

> **下一步行动**：环境安装完成后，即可按第 9 章启动 **Phase 0**：在 `RSAuto-Trading-Bot` 初始化 8 Crate Workspace 骨架、迁移 `frontend/`，并从 `Auto-Trading-Bot` 导出用于数值对拍的黄金基线数据集。
