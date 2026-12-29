use crate::ws_hub::WsHub;
use bot_bus::BusAdapter;
use bot_domain::config::{AppPaths, EnvSettings};
use bot_engine::TradingEngine;
use bot_exchange::BinanceRestClient;
use bot_optimizer::{OptimizerOrchestrator, QuantChatAgent, StrategyProfileStore};
use bot_storage::{MarketDataStore, SqliteRepository};
use dashmap::DashMap;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tokio::sync::{RwLock, Semaphore};

#[derive(Clone)]
pub struct AppState {
    pub paths: AppPaths,
    pub env: Arc<RwLock<EnvSettings>>,
    pub repo: SqliteRepository,
    pub market_store: MarketDataStore,
    pub bus: Arc<dyn BusAdapter>,
    pub rest: Arc<RwLock<Arc<BinanceRestClient>>>,
    pub engine: Arc<TradingEngine>,
    pub optimizer: Arc<OptimizerOrchestrator>,
    pub chat_agent: Arc<QuantChatAgent>,
    pub profiles: Arc<StrategyProfileStore>,
    pub rayon_pool: Arc<rayon::ThreadPool>,
    pub backtest_sem: Arc<Semaphore>,
    pub backtest_cancels: Arc<DashMap<String, Arc<AtomicBool>>>,
    pub ws_hub: Arc<WsHub>,
}

impl AppState {
    pub fn cancel_all_backtests(&self) {
        for e in self.backtest_cancels.iter() {
            e.value().store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }
}
