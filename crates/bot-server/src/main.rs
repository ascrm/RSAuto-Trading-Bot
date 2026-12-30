use anyhow::Result;
use bot_bus::{BusAdapter, InMemoryBus, SNAP_DRIFT};
use bot_domain::config::{AppPaths, EnvSettings};
use bot_domain::setup_logging;
use bot_engine::TradingEngine;
use bot_optimizer::{QuantChatAgent, StrategyProfileStore};
use bot_server::{router, state, ws_hub};
use bot_storage::{migrate_legacy_db, MarketDataStore, SqliteRepository};
use clap::{Parser, Subcommand};
use dashmap::DashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{RwLock, Semaphore};
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

#[derive(Parser)]
#[command(name = "rs-bot", about = "RSAuto-Trading-Bot Rust backend")]
struct Cli {
    #[command(subcommand)]
    command: Option<Commands>,
}

#[derive(Subcommand)]
enum Commands {
    /// Start the unified Axum gateway + TradingEngine server (default)
    Serve {
        #[arg(long)]
        host: Option<String>,
        #[arg(long)]
        port: Option<u16>,
    },
    /// One-time migration from legacy Python SQLite database
    MigrateLegacy {
        #[arg(long)]
        from: PathBuf,
        #[arg(long)]
        to: PathBuf,
        #[arg(long, default_value = "all")]
        scope: String,
    },
}

fn build_rayon_pool() -> Result<Arc<rayon::ThreadPool>> {
    let cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    let default_workers = cpus.saturating_sub(2).max(1);
    let workers = std::env::var("OPT_MAX_WORKERS")
        .ok()
        .and_then(|s| s.parse::<usize>().ok())
        .map(|n| n.clamp(1, 32))
        .unwrap_or(default_workers);
    let pool = rayon::ThreadPoolBuilder::new()
        .num_threads(workers)
        .thread_name(|i| format!("rs-bot-cpu-{i}"))
        .build()?;
    Ok(Arc::new(pool))
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let paths = AppPaths::from_env();
    paths.ensure_dirs()?;
    let _log_guard = setup_logging("backend", &paths.log_dir);
    let env_settings = EnvSettings::load(&paths.env_path);

    match cli.command {
        Some(Commands::MigrateLegacy { from, to, scope }) => {
            let repo = SqliteRepository::connect(&to).await?;
            let report = migrate_legacy_db(&from, &repo, &scope).await?;
            info!(?report, "Legacy SQLite migration completed");
            println!("{}", serde_json::to_string_pretty(&report)?);
            repo.close().await;
            return Ok(());
        }
        cmd @ (Some(Commands::Serve { .. }) | None) => {
            let (host, port) = match cmd {
                Some(Commands::Serve { host, port }) => (host, port),
                _ => (None, None),
            };
            let eff_host = host.unwrap_or_else(|| env_settings.gateway_host.clone());
            let eff_port = port.unwrap_or(env_settings.gateway_port);
            if !matches!(eff_host.as_str(), "127.0.0.1" | "localhost" | "::1") {
                error!(
                    host = %eff_host,
                    "CRITICAL: 网关绑定非回环地址 ({eff_host})，请确认已启用防火墙/反向代理鉴权！"
                );
            }

            let repo = SqliteRepository::connect(&paths.db_path).await?;
            let market_store = MarketDataStore::new(paths.market_dir.clone());
            let bus: Arc<dyn BusAdapter> = Arc::new(InMemoryBus::new());
            let profiles = Arc::new(StrategyProfileStore::new(
                repo.clone(),
                paths.data_dir.clone(),
            ));
            let rayon_pool = build_rayon_pool()?;
            let shutdown = CancellationToken::new();

            let engine = TradingEngine::create(
                paths.clone(),
                env_settings.clone(),
                repo.clone(),
                bus.clone(),
            )
            .await;
            engine.start(shutdown.clone()).await;

            let rest_lock = Arc::new(RwLock::new(engine.current_rest().await));
            let env_lock = engine.env.clone();
            let drift_snap = Arc::new(RwLock::new(bus.get_snapshot(SNAP_DRIFT).await));
            let chat_agent = Arc::new(QuantChatAgent::new(
                repo.clone(),
                market_store.clone(),
                profiles.clone(),
                env_lock.clone(),
                engine.config.clone(),
                rest_lock.clone(),
                rayon_pool.clone(),
                drift_snap,
            ));
            let ws_hub = ws_hub::WsHub::new(bus.clone());
            ws_hub.spawn_fanout(shutdown.clone());

            let state = state::AppState {
                paths,
                env: env_lock,
                repo: repo.clone(),
                market_store,
                bus,
                rest: rest_lock,
                engine: engine.clone(),
                chat_agent,
                profiles,
                rayon_pool,
                backtest_sem: Arc::new(Semaphore::new(2)),
                backtest_cancels: Arc::new(DashMap::new()),
                ws_hub,
            };

            let app = router::build_router(state.clone());
            let bind_addr = format!("{eff_host}:{eff_port}");
            let listener = tokio::net::TcpListener::bind(&bind_addr).await?;
            info!(addr = %bind_addr, "RSAuto-Trading-Bot server listening");

            let sd_sig = shutdown.clone();
            let state_sd = state.clone();
            axum::serve(listener, app)
                .with_graceful_shutdown(async move {
                    if let Err(e) = tokio::signal::ctrl_c().await {
                        warn!(error = %e, "Ctrl+C signal listener error");
                    }
                    info!("Graceful shutdown initiated...");
                    // 1. Cancel active Rayon backtest jobs
                    state_sd.cancel_all_backtests();
                    // 2. Allow short drain for compute tasks
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    // 3. Stop engine workers & flush final snapshot
                    sd_sig.cancel();
                    state_sd.engine.stop_workers().await;
                })
                .await?;

            // 4. WAL checkpoint & close SQLite pool
            repo.close().await;
            info!("Shutdown complete");
        }
    }
    Ok(())
}
