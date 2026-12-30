use bot_domain::config::{
    default_watchlist_groups, default_watchlist_items, BotConfig, WatchlistGroupRecord,
    WatchlistItemRecord, WatchlistSymbolRefRecord, WatchlistTagRecord,
};
use bot_domain::decimal_util::{dec_to_f64, format_decimal_norm, parse_decimal};
use bot_domain::error::{BotError, BotResult};
use chrono::{Datelike, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Row, SqlitePool};
use std::collections::HashMap;
use std::path::Path;
use std::str::FromStr;
use std::time::Duration;

static INIT_SCHEMA_SQL: &str = include_str!("../../../migrations/0001_init_schema.sql");

pub fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

fn dec_col(row: &sqlx::sqlite::SqliteRow, name: &str) -> Decimal {
    if let Ok(s) = row.try_get::<String, _>(name) {
        return parse_decimal(&s, Decimal::ZERO);
    }
    if let Ok(f) = row.try_get::<f64, _>(name) {
        return Decimal::from_f64_retain(f).unwrap_or(Decimal::ZERO);
    }
    Decimal::ZERO
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrderRecord {
    pub id: i64,
    pub client_order_id: String,
    pub exchange_order_id: String,
    pub symbol: String,
    pub side: String,
    pub order_type: String,
    pub price: Decimal,
    pub signal_price: Decimal,
    pub quantity: Decimal,
    pub filled_qty: Decimal,
    pub sl_price: Decimal,
    pub tp_price: Decimal,
    pub meta_json: String,
    pub status: String,
    pub reduce_only: bool,
    pub strategy: String,
    pub reason: String,
    pub mode: String,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FillInsert {
    pub order_id: Option<i64>,
    pub client_order_id: String,
    pub exchange_trade_id: String,
    pub symbol: String,
    pub side: String,
    pub price: Decimal,
    pub quantity: Decimal,
    pub quote_amount: Decimal,
    pub role: String,
    pub fee: Decimal,
    pub fee_asset: String,
    pub strategy: String,
    pub mode: String,
    pub ts_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PositionRecord {
    pub mode: String,
    pub symbol: String,
    pub side: String,
    pub strategy: String,
    pub entry_price: Decimal,
    pub qty: Decimal,
    pub margin: Decimal,
    pub leverage: i32,
    pub stop_loss: Decimal,
    pub init_stop_loss: Decimal,
    pub take_profit: Decimal,
    pub stop_order_id: String,
    pub take_profit_order_id: String,
    pub peak_price: Decimal,
    pub trough_price: Decimal,
    pub entry_fee_share: Decimal,
    pub opened_at_ms: i64,
    pub partial_closed: bool,
    pub trailing_activated: bool,
    pub extra_json: String,
    pub updated_at_ms: i64,
}

#[derive(Clone)]
pub struct SqliteRepository {
    pub(crate) pool: SqlitePool,
}

impl SqliteRepository {
    pub async fn connect(db_path: &Path) -> BotResult<Self> {
        if let Some(parent) = db_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let opts = SqliteConnectOptions::new()
            .filename(db_path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Normal)
            .busy_timeout(Duration::from_millis(5000))
            .foreign_keys(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(8)
            .acquire_timeout(Duration::from_secs(10))
            .connect_with(opts)
            .await
            .map_err(|e| BotError::Storage(format!("连接 SQLite 失败: {e}")))?;

        let repo = Self { pool };
        repo.init_schema().await?;
        Ok(repo)
    }

    pub async fn connect_in_memory() -> BotResult<Self> {
        let opts = SqliteConnectOptions::new()
            .filename(":memory:")
            .journal_mode(SqliteJournalMode::Wal)
            .foreign_keys(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(opts)
            .await
            .map_err(|e| BotError::Storage(format!("创建内存 SQLite 失败: {e}")))?;
        let repo = Self { pool };
        repo.init_schema().await?;
        Ok(repo)
    }

    async fn init_schema(&self) -> BotResult<()> {
        sqlx::raw_sql(INIT_SCHEMA_SQL)
            .execute(&self.pool)
            .await
            .map_err(|e| BotError::Storage(format!("初始化 SQLite Schema 失败: {e}")))?;
        Ok(())
    }

    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    pub async fn checkpoint_passive(&self) {
        let _ = sqlx::query("PRAGMA wal_checkpoint(PASSIVE)")
            .execute(&self.pool)
            .await;
    }

    pub async fn close(&self) {
        self.checkpoint_passive().await;
        self.pool.close().await;
    }

    // ==================== KV State ====================

    pub async fn get_kv(&self, key: &str) -> BotResult<Option<Value>> {
        let row = sqlx::query("SELECT value_json FROM kv_state WHERE key = ?")
            .bind(key)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        let Some(r) = row else {
            return Ok(None);
        };
        let raw: String = r.try_get("value_json").unwrap_or_default();
        Ok(serde_json::from_str(&raw).ok())
    }

    pub async fn set_kv(&self, key: &str, value: &Value) -> BotResult<()> {
        let json_str = serde_json::to_string(value)
            .map_err(|e| BotError::Storage(format!("序列化 kv_state 失败: {e}")))?;
        sqlx::query(
            "INSERT INTO kv_state (key, value_json, updated_at_ms) VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_ms = excluded.updated_at_ms",
        )
        .bind(key)
        .bind(json_str)
        .bind(now_ms())
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    // ==================== Settings & Audit ====================

    pub async fn get_bot_config(&self) -> BotResult<Option<BotConfig>> {
        let row = sqlx::query("SELECT config_json FROM bot_settings WHERE id = 1")
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        let Some(r) = row else {
            return Ok(None);
        };
        let raw: String = r.try_get("config_json").unwrap_or_default();
        let mut cfg: BotConfig = serde_json::from_str(&raw)
            .map_err(|e| BotError::Storage(format!("解析 bot_settings 失败: {e}")))?;
        cfg.sanitize();
        Ok(Some(cfg))
    }

    pub async fn ensure_bot_config_seeded(&self, default_mode: &str) -> BotResult<BotConfig> {
        if let Some(cfg) = self.get_bot_config().await? {
            return Ok(cfg);
        }
        let mut cfg = BotConfig {
            mode: default_mode.to_string(),
            ..BotConfig::default()
        };
        cfg.sanitize();
        self.save_bot_config(&cfg, "seed", json!({"mode": cfg.mode}))
            .await?;
        Ok(cfg)
    }

    pub async fn save_bot_config(
        &self,
        cfg: &BotConfig,
        source: &str,
        diff: Value,
    ) -> BotResult<()> {
        let mut clean = cfg.clone();
        clean.sanitize();
        let json_str =
            serde_json::to_string(&clean).map_err(|e| BotError::Storage(e.to_string()))?;
        let diff_str = serde_json::to_string(&diff).unwrap_or_else(|_| "{}".to_string());
        let ts = now_ms();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        sqlx::query(
            "INSERT INTO bot_settings (id, config_json, updated_at_ms) VALUES (1, ?, ?)
             ON CONFLICT(id) DO UPDATE SET config_json = excluded.config_json, updated_at_ms = excluded.updated_at_ms",
        )
        .bind(json_str)
        .bind(ts)
        .execute(&mut *tx)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        sqlx::query(
            "INSERT INTO settings_audit_log (source, diff_json, created_at_ms) VALUES (?, ?, ?)",
        )
        .bind(source)
        .bind(diff_str)
        .bind(ts)
        .execute(&mut *tx)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        tx.commit()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn list_settings_audit(&self, limit: i64) -> BotResult<Vec<Value>> {
        let lim = limit.clamp(1, 200);
        let rows = sqlx::query(
            "SELECT id, source, diff_json, created_at_ms FROM settings_audit_log ORDER BY created_at_ms DESC LIMIT ?",
        )
        .bind(lim)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let diff_raw: String = r.try_get("diff_json").unwrap_or_else(|_| "{}".to_string());
                let diff: Value = serde_json::from_str(&diff_raw).unwrap_or_else(|_| json!({}));
                json!({
                    "id": r.try_get::<i64, _>("id").unwrap_or(0),
                    "source": r.try_get::<String, _>("source").unwrap_or_default(),
                    "diff": diff,
                    "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
                })
            })
            .collect())
    }

    // ==================== Watchlist ====================

    pub async fn load_watchlist(
        &self,
    ) -> BotResult<(
        Vec<WatchlistItemRecord>,
        Vec<WatchlistTagRecord>,
        Vec<WatchlistGroupRecord>,
    )> {
        let tag_rows = sqlx::query(
            "SELECT id, name, color, sort_order FROM watchlist_tags ORDER BY sort_order ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        let tags: Vec<WatchlistTagRecord> = tag_rows
            .into_iter()
            .map(|r| WatchlistTagRecord {
                id: r.try_get("id").unwrap_or_default(),
                name: r.try_get("name").unwrap_or_default(),
                color: r.try_get("color").unwrap_or_else(|_| "blue".to_string()),
                order: r.try_get::<i64, _>("sort_order").unwrap_or(0) as i32,
            })
            .collect();

        let item_rows = sqlx::query(
            "SELECT symbol, market, label, tag_ids_json, added_at_ts FROM watchlist_items ORDER BY sort_order ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        let items: Vec<WatchlistItemRecord> = item_rows
            .into_iter()
            .map(|r| {
                let tids: String = r
                    .try_get("tag_ids_json")
                    .unwrap_or_else(|_| "[]".to_string());
                WatchlistItemRecord {
                    symbol: r.try_get("symbol").unwrap_or_default(),
                    market: r
                        .try_get("market")
                        .unwrap_or_else(|_| "futures".to_string()),
                    label: r.try_get("label").unwrap_or_default(),
                    tag_ids: serde_json::from_str(&tids).unwrap_or_default(),
                    added_at_ts: r.try_get("added_at_ts").unwrap_or(0),
                }
            })
            .collect();

        let grp_rows = sqlx::query(
            "SELECT id, name, is_default FROM watchlist_groups ORDER BY sort_order ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        if grp_rows.is_empty() && items.is_empty() {
            return Ok((default_watchlist_items(), tags, default_watchlist_groups()));
        }

        let gi_rows = sqlx::query(
            "SELECT group_id, symbol, market FROM watchlist_group_items ORDER BY sort_order ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        let mut group_items: HashMap<String, Vec<WatchlistSymbolRefRecord>> = HashMap::new();
        for r in gi_rows {
            let gid: String = r.try_get("group_id").unwrap_or_default();
            group_items
                .entry(gid)
                .or_default()
                .push(WatchlistSymbolRefRecord {
                    symbol: r.try_get("symbol").unwrap_or_default(),
                    market: r
                        .try_get("market")
                        .unwrap_or_else(|_| "futures".to_string()),
                });
        }
        let groups: Vec<WatchlistGroupRecord> = grp_rows
            .into_iter()
            .map(|r| {
                let id: String = r.try_get("id").unwrap_or_default();
                let is_def = r.try_get::<i64, _>("is_default").unwrap_or(0) != 0;
                let refs = group_items.remove(&id).unwrap_or_default();
                WatchlistGroupRecord {
                    id,
                    name: r.try_get("name").unwrap_or_default(),
                    is_default: is_def,
                    items: refs,
                }
            })
            .collect();

        let final_groups = if groups.is_empty() {
            default_watchlist_groups()
        } else {
            groups
        };
        Ok((items, tags, final_groups))
    }

    pub async fn save_watchlist(
        &self,
        items: &[WatchlistItemRecord],
        tags: &[WatchlistTagRecord],
        groups: &[WatchlistGroupRecord],
    ) -> BotResult<()> {
        let ts = now_ms();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        sqlx::query("DELETE FROM watchlist_group_items")
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        sqlx::query("DELETE FROM watchlist_groups")
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        sqlx::query("DELETE FROM watchlist_items")
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        sqlx::query("DELETE FROM watchlist_tags")
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;

        for (idx, t) in tags.iter().enumerate() {
            sqlx::query(
                "INSERT INTO watchlist_tags (id, name, color, sort_order, updated_at_ms) VALUES (?, ?, ?, ?, ?)",
            )
            .bind(&t.id)
            .bind(&t.name)
            .bind(&t.color)
            .bind(idx as i64)
            .bind(ts)
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        }
        for (idx, it) in items.iter().enumerate() {
            let tids = serde_json::to_string(&it.tag_ids).unwrap_or_else(|_| "[]".to_string());
            sqlx::query(
                "INSERT INTO watchlist_items (symbol, market, label, tag_ids_json, added_at_ts, sort_order, updated_at_ms)
                 VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&it.symbol)
            .bind(&it.market)
            .bind(&it.label)
            .bind(tids)
            .bind(it.added_at_ts)
            .bind(idx as i64)
            .bind(ts)
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        }
        for (gidx, g) in groups.iter().enumerate() {
            sqlx::query(
                "INSERT INTO watchlist_groups (id, name, is_default, sort_order, updated_at_ms) VALUES (?, ?, ?, ?, ?)",
            )
            .bind(&g.id)
            .bind(&g.name)
            .bind(i64::from(g.is_default))
            .bind(gidx as i64)
            .bind(ts)
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
            for (iidx, iref) in g.items.iter().enumerate() {
                sqlx::query(
                    "INSERT INTO watchlist_group_items (group_id, symbol, market, sort_order) VALUES (?, ?, ?, ?)",
                )
                .bind(&g.id)
                .bind(&iref.symbol)
                .bind(&iref.market)
                .bind(iidx as i64)
                .execute(&mut *tx)
                .await
                .map_err(|e| BotError::Storage(e.to_string()))?;
            }
        }
        tx.commit()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    // ==================== Positions ====================

    fn row_to_position(r: &sqlx::sqlite::SqliteRow) -> PositionRecord {
        PositionRecord {
            mode: r.try_get("mode").unwrap_or_default(),
            symbol: r.try_get("symbol").unwrap_or_default(),
            side: r.try_get("side").unwrap_or_default(),
            strategy: r.try_get("strategy").unwrap_or_default(),
            entry_price: dec_col(r, "entry_price"),
            qty: dec_col(r, "qty"),
            margin: dec_col(r, "margin"),
            leverage: r.try_get::<i64, _>("leverage").unwrap_or(3) as i32,
            stop_loss: dec_col(r, "stop_loss"),
            init_stop_loss: dec_col(r, "init_stop_loss"),
            take_profit: dec_col(r, "take_profit"),
            stop_order_id: r.try_get("stop_order_id").unwrap_or_default(),
            take_profit_order_id: r.try_get("take_profit_order_id").unwrap_or_default(),
            peak_price: dec_col(r, "peak_price"),
            trough_price: dec_col(r, "trough_price"),
            entry_fee_share: dec_col(r, "entry_fee_share"),
            opened_at_ms: r.try_get("opened_at_ms").unwrap_or(0),
            partial_closed: r.try_get::<i64, _>("partial_closed").unwrap_or(0) != 0,
            trailing_activated: r.try_get::<i64, _>("trailing_activated").unwrap_or(0) != 0,
            extra_json: r.try_get("extra_json").unwrap_or_else(|_| "{}".to_string()),
            updated_at_ms: r.try_get("updated_at_ms").unwrap_or(0),
        }
    }

    pub async fn get_positions(&self, mode: &str) -> BotResult<Vec<PositionRecord>> {
        let rows = sqlx::query(
            "SELECT mode, symbol, side, strategy, entry_price, qty, margin, leverage, stop_loss, init_stop_loss,
                    take_profit, stop_order_id, take_profit_order_id, peak_price, trough_price, entry_fee_share,
                    opened_at_ms, partial_closed, trailing_activated, extra_json, updated_at_ms
             FROM positions WHERE mode = ? ORDER BY updated_at_ms DESC",
        )
        .bind(mode)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows.iter().map(Self::row_to_position).collect())
    }

    pub async fn get_position(
        &self,
        mode: &str,
        symbol: &str,
    ) -> BotResult<Option<PositionRecord>> {
        let row = sqlx::query(
            "SELECT mode, symbol, side, strategy, entry_price, qty, margin, leverage, stop_loss, init_stop_loss,
                    take_profit, stop_order_id, take_profit_order_id, peak_price, trough_price, entry_fee_share,
                    opened_at_ms, partial_closed, trailing_activated, extra_json, updated_at_ms
             FROM positions WHERE mode = ? AND symbol = ?",
        )
        .bind(mode)
        .bind(symbol)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(row.as_ref().map(Self::row_to_position))
    }

    pub async fn upsert_position(&self, p: &PositionRecord) -> BotResult<()> {
        sqlx::query(
            "INSERT INTO positions (mode, symbol, side, strategy, entry_price, qty, margin, leverage, stop_loss,
                                    init_stop_loss, take_profit, stop_order_id, take_profit_order_id, peak_price,
                                    trough_price, entry_fee_share, opened_at_ms, partial_closed, trailing_activated,
                                    extra_json, updated_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(mode, symbol) DO UPDATE SET
               side=excluded.side, strategy=excluded.strategy, entry_price=excluded.entry_price, qty=excluded.qty,
               margin=excluded.margin, leverage=excluded.leverage, stop_loss=excluded.stop_loss,
               init_stop_loss=excluded.init_stop_loss, take_profit=excluded.take_profit,
               stop_order_id=excluded.stop_order_id, take_profit_order_id=excluded.take_profit_order_id,
               peak_price=excluded.peak_price, trough_price=excluded.trough_price,
               entry_fee_share=excluded.entry_fee_share, opened_at_ms=excluded.opened_at_ms,
               partial_closed=excluded.partial_closed, trailing_activated=excluded.trailing_activated,
               extra_json=excluded.extra_json, updated_at_ms=excluded.updated_at_ms",
        )
        .bind(&p.mode)
        .bind(&p.symbol)
        .bind(&p.side)
        .bind(&p.strategy)
        .bind(format_decimal_norm(p.entry_price))
        .bind(format_decimal_norm(p.qty))
        .bind(format_decimal_norm(p.margin))
        .bind(p.leverage as i64)
        .bind(format_decimal_norm(p.stop_loss))
        .bind(format_decimal_norm(p.init_stop_loss))
        .bind(format_decimal_norm(p.take_profit))
        .bind(&p.stop_order_id)
        .bind(&p.take_profit_order_id)
        .bind(format_decimal_norm(p.peak_price))
        .bind(format_decimal_norm(p.trough_price))
        .bind(format_decimal_norm(p.entry_fee_share))
        .bind(p.opened_at_ms)
        .bind(i64::from(p.partial_closed))
        .bind(i64::from(p.trailing_activated))
        .bind(&p.extra_json)
        .bind(now_ms())
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn delete_position(&self, mode: &str, symbol: &str) -> BotResult<()> {
        sqlx::query("DELETE FROM positions WHERE mode = ? AND symbol = ?")
            .bind(mode)
            .bind(symbol)
            .execute(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn clear_positions(&self, mode: &str) -> BotResult<()> {
        sqlx::query("DELETE FROM positions WHERE mode = ?")
            .bind(mode)
            .execute(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    // ==================== Orders & Fills ====================

    fn row_to_order(r: &sqlx::sqlite::SqliteRow) -> OrderRecord {
        OrderRecord {
            id: r.try_get("id").unwrap_or(0),
            client_order_id: r.try_get("client_order_id").unwrap_or_default(),
            exchange_order_id: r.try_get("exchange_order_id").unwrap_or_default(),
            symbol: r.try_get("symbol").unwrap_or_default(),
            side: r.try_get("side").unwrap_or_default(),
            order_type: r.try_get("order_type").unwrap_or_default(),
            price: dec_col(r, "price"),
            signal_price: dec_col(r, "signal_price"),
            quantity: dec_col(r, "quantity"),
            filled_qty: dec_col(r, "filled_qty"),
            sl_price: dec_col(r, "sl_price"),
            tp_price: dec_col(r, "tp_price"),
            meta_json: r.try_get("meta_json").unwrap_or_else(|_| "{}".to_string()),
            status: r.try_get("status").unwrap_or_default(),
            reduce_only: r.try_get::<i64, _>("reduce_only").unwrap_or(0) != 0,
            strategy: r.try_get("strategy").unwrap_or_default(),
            reason: r.try_get("reason").unwrap_or_default(),
            mode: r.try_get("mode").unwrap_or_default(),
            created_at_ms: r.try_get("created_at_ms").unwrap_or(0),
            updated_at_ms: r.try_get("updated_at_ms").unwrap_or(0),
        }
    }

    pub async fn get_order_by_client_id(
        &self,
        client_order_id: &str,
    ) -> BotResult<Option<OrderRecord>> {
        let row = sqlx::query(
            "SELECT id, client_order_id, exchange_order_id, symbol, side, order_type, price, signal_price,
                    quantity, filled_qty, sl_price, tp_price, meta_json, status, reduce_only, strategy,
                    reason, mode, created_at_ms, updated_at_ms
             FROM orders WHERE client_order_id = ?",
        )
        .bind(client_order_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(row.as_ref().map(Self::row_to_order))
    }

    pub async fn upsert_order(&self, o: &OrderRecord) -> BotResult<i64> {
        let ts = now_ms();
        let created = if o.created_at_ms > 0 {
            o.created_at_ms
        } else {
            ts
        };
        sqlx::query(
            "INSERT INTO orders (client_order_id, exchange_order_id, symbol, side, order_type, price, signal_price,
                                 quantity, filled_qty, sl_price, tp_price, meta_json, status, reduce_only,
                                 strategy, reason, mode, created_at_ms, updated_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(client_order_id) DO UPDATE SET
               exchange_order_id = CASE WHEN excluded.exchange_order_id != '' THEN excluded.exchange_order_id ELSE orders.exchange_order_id END,
               price = CASE WHEN excluded.price != '0' THEN excluded.price ELSE orders.price END,
               filled_qty = excluded.filled_qty,
               sl_price = CASE WHEN excluded.sl_price != '0' THEN excluded.sl_price ELSE orders.sl_price END,
               tp_price = CASE WHEN excluded.tp_price != '0' THEN excluded.tp_price ELSE orders.tp_price END,
               meta_json = CASE WHEN excluded.meta_json != '{}' THEN excluded.meta_json ELSE orders.meta_json END,
               status = excluded.status,
               reason = CASE WHEN excluded.reason != '' THEN excluded.reason ELSE orders.reason END,
               updated_at_ms = excluded.updated_at_ms",
        )
        .bind(&o.client_order_id)
        .bind(&o.exchange_order_id)
        .bind(&o.symbol)
        .bind(&o.side)
        .bind(&o.order_type)
        .bind(format_decimal_norm(o.price))
        .bind(format_decimal_norm(o.signal_price))
        .bind(format_decimal_norm(o.quantity))
        .bind(format_decimal_norm(o.filled_qty))
        .bind(format_decimal_norm(o.sl_price))
        .bind(format_decimal_norm(o.tp_price))
        .bind(&o.meta_json)
        .bind(&o.status)
        .bind(i64::from(o.reduce_only))
        .bind(&o.strategy)
        .bind(&o.reason)
        .bind(&o.mode)
        .bind(created)
        .bind(ts)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        let id = sqlx::query_scalar::<_, i64>("SELECT id FROM orders WHERE client_order_id = ?")
            .bind(&o.client_order_id)
            .fetch_one(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(id)
    }

    /// Idempotent fill insert (partial unique index on `(mode, symbol, exchange_trade_id)`).
    /// Returns `true` if a new row was inserted, `false` if duplicate trade was ignored.
    pub async fn insert_fill_idempotent(&self, f: &FillInsert) -> BotResult<bool> {
        let res = sqlx::query(
            "INSERT OR IGNORE INTO fills (order_id, client_order_id, exchange_trade_id, symbol, side, price,
                                          quantity, quote_amount, role, fee, fee_asset, strategy, mode, ts_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(f.order_id)
        .bind(&f.client_order_id)
        .bind(&f.exchange_trade_id)
        .bind(&f.symbol)
        .bind(&f.side)
        .bind(format_decimal_norm(f.price))
        .bind(format_decimal_norm(f.quantity))
        .bind(format_decimal_norm(f.quote_amount))
        .bind(&f.role)
        .bind(format_decimal_norm(f.fee))
        .bind(&f.fee_asset)
        .bind(&f.strategy)
        .bind(&f.mode)
        .bind(f.ts_ms)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn update_fill_fee(
        &self,
        mode: &str,
        symbol: &str,
        exchange_trade_id: &str,
        fee: Decimal,
        fee_asset: &str,
    ) -> BotResult<()> {
        if exchange_trade_id.is_empty() {
            return Ok(());
        }
        sqlx::query(
            "UPDATE fills SET fee = ?, fee_asset = ? WHERE mode = ? AND symbol = ? AND exchange_trade_id = ?",
        )
        .bind(format_decimal_norm(fee))
        .bind(fee_asset)
        .bind(mode)
        .bind(symbol)
        .bind(exchange_trade_id)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn insert_closed_pnl(
        &self,
        symbol: &str,
        side: &str,
        strategy: &str,
        open_ts_ms: i64,
        close_ts_ms: i64,
        entry_price: Decimal,
        exit_price: Decimal,
        quantity: Decimal,
        gross_pnl: Decimal,
        fee_total: Decimal,
        net_pnl: Decimal,
        return_pct: Decimal,
        close_reason: &str,
        mode: &str,
    ) -> BotResult<()> {
        let hold_sec = ((close_ts_ms - open_ts_ms) / 1000).max(0);
        sqlx::query(
            "INSERT INTO closed_pnl (symbol, side, strategy, open_ts_ms, close_ts_ms, hold_sec, entry_price,
                                     exit_price, quantity, gross_pnl, fee_total, net_pnl, return_pct, close_reason, mode)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(symbol)
        .bind(side)
        .bind(strategy)
        .bind(open_ts_ms)
        .bind(close_ts_ms)
        .bind(hold_sec)
        .bind(format_decimal_norm(entry_price))
        .bind(format_decimal_norm(exit_price))
        .bind(format_decimal_norm(quantity))
        .bind(format_decimal_norm(gross_pnl))
        .bind(format_decimal_norm(fee_total))
        .bind(format_decimal_norm(net_pnl))
        .bind(format_decimal_norm(return_pct))
        .bind(close_reason)
        .bind(mode)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn insert_funding_fee(
        &self,
        symbol: &str,
        side: &str,
        notional: Decimal,
        funding_rate: Decimal,
        amount: Decimal,
        mode: &str,
        ts_ms: i64,
    ) -> BotResult<()> {
        sqlx::query(
            "INSERT INTO funding_fees (symbol, side, notional, funding_rate, amount, mode, ts_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(symbol)
        .bind(side)
        .bind(format_decimal_norm(notional))
        .bind(format_decimal_norm(funding_rate))
        .bind(format_decimal_norm(amount))
        .bind(mode)
        .bind(ts_ms)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn insert_transfer(
        &self,
        transfer_type: &str,
        asset: &str,
        amount: Decimal,
        balance_after: Decimal,
        note: &str,
        mode: &str,
    ) -> BotResult<()> {
        sqlx::query(
            "INSERT INTO transfers (transfer_type, asset, amount, balance_after, status, note, mode, ts_ms)
             VALUES (?, ?, ?, ?, 'COMPLETED', ?, ?, ?)",
        )
        .bind(transfer_type)
        .bind(asset)
        .bind(format_decimal_norm(amount))
        .bind(format_decimal_norm(balance_after))
        .bind(note)
        .bind(mode)
        .bind(now_ms())
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn insert_equity_snapshot(
        &self,
        mode: &str,
        wallet_balance: Decimal,
        available_balance: Decimal,
        used_margin: Decimal,
        unrealized_pnl: Decimal,
        total_equity: Decimal,
        drawdown_pct: Decimal,
        position_count: i64,
    ) -> BotResult<()> {
        sqlx::query(
            "INSERT INTO equity_snapshots (mode, wallet_balance, available_balance, used_margin, unrealized_pnl,
                                           total_equity, drawdown_pct, position_count, ts_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(mode)
        .bind(format_decimal_norm(wallet_balance))
        .bind(format_decimal_norm(available_balance))
        .bind(format_decimal_norm(used_margin))
        .bind(format_decimal_norm(unrealized_pnl))
        .bind(format_decimal_norm(total_equity))
        .bind(format_decimal_norm(drawdown_pct))
        .bind(position_count)
        .bind(now_ms())
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn latest_equity_value(&self, mode: &str) -> BotResult<Option<f64>> {
        let row = sqlx::query(
            "SELECT total_equity FROM equity_snapshots WHERE mode = ? ORDER BY ts_ms DESC LIMIT 1",
        )
        .bind(mode)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(row.map(|r| dec_to_f64(dec_col(&r, "total_equity"))))
    }

    pub async fn insert_log(
        &self,
        level: &str,
        category: &str,
        symbol: &str,
        message: &str,
        context: Value,
    ) -> BotResult<i64> {
        let ts = now_ms();
        let ctx_s = serde_json::to_string(&context).unwrap_or_else(|_| "{}".to_string());
        let id = sqlx::query(
            "INSERT INTO logs (level, category, symbol, message, context_json, ts_ms) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(level)
        .bind(category)
        .bind(symbol)
        .bind(message)
        .bind(ctx_s)
        .bind(ts)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?
        .last_insert_rowid();
        Ok(id)
    }

    pub async fn prune_old_records(&self, retention_days: i64) -> BotResult<()> {
        let cutoff = now_ms() - retention_days.max(1) * 86_400_000;
        let _ = sqlx::query("DELETE FROM equity_snapshots WHERE ts_ms < ?")
            .bind(cutoff)
            .execute(&self.pool)
            .await;
        let _ = sqlx::query("DELETE FROM logs WHERE ts_ms < ?")
            .bind(cutoff)
            .execute(&self.pool)
            .await;
        Ok(())
    }

    pub async fn reset_paper_ledger(&self, initial_usdt: Decimal) -> BotResult<()> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        for sql in [
            "DELETE FROM positions WHERE mode = 'PAPER'",
            "DELETE FROM orders WHERE mode = 'PAPER'",
            "DELETE FROM fills WHERE mode = 'PAPER'",
            "DELETE FROM closed_pnl WHERE mode = 'PAPER'",
            "DELETE FROM funding_fees WHERE mode = 'PAPER'",
            "DELETE FROM transfers WHERE mode = 'PAPER'",
            "DELETE FROM equity_snapshots WHERE mode = 'PAPER'",
            "DELETE FROM kv_state WHERE key IN ('paper_wallet', 'risk_state:PAPER', 'cooldowns:PAPER')",
        ] {
            sqlx::query(sql)
                .execute(&mut *tx)
                .await
                .map_err(|e| BotError::Storage(e.to_string()))?;
        }
        let wallet = json!({
            "wallet_balance": format_decimal_norm(initial_usdt),
            "open_orders": []
        });
        sqlx::query(
            "INSERT INTO kv_state (key, value_json, updated_at_ms) VALUES ('paper_wallet', ?, ?)
             ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at_ms=excluded.updated_at_ms",
        )
        .bind(serde_json::to_string(&wallet).unwrap_or_default())
        .bind(now_ms())
        .execute(&mut *tx)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        tx.commit()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    // ==================== Records Summary & List (P1-08 index-bound) ====================

    pub async fn get_records_summary(&self, mode: &str) -> BotResult<Value> {
        let now = Utc::now();
        let now_i = now.timestamp_millis();
        let start_today = Utc::now()
            .date_naive()
            .and_hms_opt(0, 0, 0)
            .map(|dt| dt.and_utc().timestamp_millis())
            .unwrap_or(now_i - 86_400_000);
        let _ = now.year();
        let start_7d = now_i - 7 * 86_400_000;
        let start_30d = now_i - 30 * 86_400_000;

        let pnl_rows = sqlx::query(
            "SELECT close_ts_ms, net_pnl FROM closed_pnl WHERE mode = ? AND close_ts_ms >= ?",
        )
        .bind(mode)
        .bind(start_30d)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;

        let mut today_pnl = Decimal::ZERO;
        let mut pnl_7d = Decimal::ZERO;
        let mut pnl_30d = Decimal::ZERO;
        for r in pnl_rows {
            let ts: i64 = r.try_get("close_ts_ms").unwrap_or(0);
            let net = dec_col(&r, "net_pnl");
            pnl_30d += net;
            if ts >= start_7d {
                pnl_7d += net;
            }
            if ts >= start_today {
                today_pnl += net;
            }
        }

        let fill_rows = sqlx::query("SELECT fee FROM fills WHERE mode = ? AND ts_ms >= ?")
            .bind(mode)
            .bind(start_30d)
            .fetch_all(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        let mut total_fees = Decimal::ZERO;
        for r in fill_rows {
            total_fees += dec_col(&r, "fee");
        }

        let fund_rows =
            sqlx::query("SELECT amount FROM funding_fees WHERE mode = ? AND ts_ms >= ?")
                .bind(mode)
                .bind(start_30d)
                .fetch_all(&self.pool)
                .await
                .map_err(|e| BotError::Storage(e.to_string()))?;
        let mut total_funding = Decimal::ZERO;
        for r in fund_rows {
            total_funding += dec_col(&r, "amount");
        }

        let snap = sqlx::query(
            "SELECT total_equity, available_balance FROM equity_snapshots WHERE mode = ? ORDER BY ts_ms DESC LIMIT 1",
        )
        .bind(mode)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        let (total_eq, avail_bal) = snap
            .map(|r| {
                (
                    dec_col(&r, "total_equity"),
                    dec_col(&r, "available_balance"),
                )
            })
            .unwrap_or((Decimal::ZERO, Decimal::ZERO));

        Ok(json!({
            "totalEquity": dec_to_f64(total_eq),
            "availableBalance": dec_to_f64(avail_bal),
            "todayPnl": dec_to_f64(today_pnl),
            "pnl7d": dec_to_f64(pnl_7d),
            "pnl30d": dec_to_f64(pnl_30d),
            "totalFees": dec_to_f64(total_fees),
            "totalFundingFees": dec_to_f64(total_funding),
        }))
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn list_records(
        &self,
        tab: &str,
        mode: &str,
        symbol: Option<&str>,
        side: Option<&str>,
        strategy: Option<&str>,
        start_ts: Option<i64>,
        end_ts: Option<i64>,
        q: Option<&str>,
        page: i64,
        page_size: i64,
    ) -> BotResult<(i64, Vec<Value>)> {
        let p = page.max(1);
        let ps = page_size.clamp(1, 500);
        let offset = (p - 1) * ps;

        let sym_filter = symbol
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty());
        let side_filter = side
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty());
        let strat_filter = strategy
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let q_filter = q
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty());

        match tab {
            "closed_pnl" => {
                let rows = sqlx::query(
                    "SELECT id, symbol, side, strategy, open_ts_ms, close_ts_ms, hold_sec, entry_price, exit_price,
                            quantity, gross_pnl, fee_total, net_pnl, return_pct, close_reason, mode
                     FROM closed_pnl WHERE mode = ? ORDER BY close_ts_ms DESC LIMIT 2000",
                )
                .bind(mode)
                .fetch_all(&self.pool)
                .await
                .map_err(|e| BotError::Storage(e.to_string()))?;
                let filtered: Vec<Value> = rows
                    .into_iter()
                    .filter(|r| {
                        let ts: i64 = r.try_get("close_ts_ms").unwrap_or(0);
                        let sy: String = r.try_get("symbol").unwrap_or_default();
                        let sd: String = r.try_get("side").unwrap_or_default();
                        let st: String = r.try_get("strategy").unwrap_or_default();
                        let rs: String = r.try_get("close_reason").unwrap_or_default();
                        if sym_filter.as_deref().is_some_and(|f| !sy.contains(f)) {
                            return false;
                        }
                        if side_filter.as_deref().is_some_and(|f| !sd.eq_ignore_ascii_case(f)) {
                            return false;
                        }
                        if strat_filter.as_deref().is_some_and(|f| st != f) {
                            return false;
                        }
                        if start_ts.is_some_and(|s| ts < s) || end_ts.is_some_and(|e| ts > e) {
                            return false;
                        }
                        if let Some(qf) = &q_filter {
                            let hay = format!("{sy} {st} {rs}").to_ascii_lowercase();
                            if !hay.contains(qf) {
                                return false;
                            }
                        }
                        true
                    })
                    .map(|r| {
                        json!({
                            "id": r.try_get::<i64, _>("id").unwrap_or(0),
                            "symbol": r.try_get::<String, _>("symbol").unwrap_or_default(),
                            "side": r.try_get::<String, _>("side").unwrap_or_default(),
                            "strategy": r.try_get::<String, _>("strategy").unwrap_or_default(),
                            "openTsMs": r.try_get::<i64, _>("open_ts_ms").unwrap_or(0),
                            "closeTsMs": r.try_get::<i64, _>("close_ts_ms").unwrap_or(0),
                            "holdSec": r.try_get::<i64, _>("hold_sec").unwrap_or(0),
                            "entryPrice": dec_to_f64(dec_col(&r, "entry_price")),
                            "exitPrice": dec_to_f64(dec_col(&r, "exit_price")),
                            "quantity": dec_to_f64(dec_col(&r, "quantity")),
                            "grossPnl": dec_to_f64(dec_col(&r, "gross_pnl")),
                            "feeTotal": dec_to_f64(dec_col(&r, "fee_total")),
                            "netPnl": dec_to_f64(dec_col(&r, "net_pnl")),
                            "returnPct": dec_to_f64(dec_col(&r, "return_pct")),
                            "closeReason": r.try_get::<String, _>("close_reason").unwrap_or_default(),
                            "mode": r.try_get::<String, _>("mode").unwrap_or_default(),
                        })
                    })
                    .collect();
                let total = filtered.len() as i64;
                let items = filtered
                    .into_iter()
                    .skip(offset as usize)
                    .take(ps as usize)
                    .collect();
                Ok((total, items))
            }
            "funding" => {
                let rows = sqlx::query(
                    "SELECT id, symbol, side, notional, funding_rate, amount, mode, ts_ms
                     FROM funding_fees WHERE mode = ? ORDER BY ts_ms DESC LIMIT 2000",
                )
                .bind(mode)
                .fetch_all(&self.pool)
                .await
                .map_err(|e| BotError::Storage(e.to_string()))?;
                let filtered: Vec<Value> = rows
                    .into_iter()
                    .filter(|r| {
                        let ts: i64 = r.try_get("ts_ms").unwrap_or(0);
                        let sy: String = r.try_get("symbol").unwrap_or_default();
                        if sym_filter.as_deref().is_some_and(|f| !sy.contains(f)) {
                            return false;
                        }
                        if start_ts.is_some_and(|s| ts < s) || end_ts.is_some_and(|e| ts > e) {
                            return false;
                        }
                        true
                    })
                    .map(|r| {
                        json!({
                            "id": r.try_get::<i64, _>("id").unwrap_or(0),
                            "symbol": r.try_get::<String, _>("symbol").unwrap_or_default(),
                            "side": r.try_get::<String, _>("side").unwrap_or_default(),
                            "notional": dec_to_f64(dec_col(&r, "notional")),
                            "fundingRate": dec_to_f64(dec_col(&r, "funding_rate")),
                            "amount": dec_to_f64(dec_col(&r, "amount")),
                            "mode": r.try_get::<String, _>("mode").unwrap_or_default(),
                            "tsMs": r.try_get::<i64, _>("ts_ms").unwrap_or(0),
                        })
                    })
                    .collect();
                let total = filtered.len() as i64;
                let items = filtered
                    .into_iter()
                    .skip(offset as usize)
                    .take(ps as usize)
                    .collect();
                Ok((total, items))
            }
            "transfers" => {
                let rows = sqlx::query(
                    "SELECT id, transfer_type, asset, amount, balance_after, status, note, mode, ts_ms
                     FROM transfers WHERE mode = ? ORDER BY ts_ms DESC LIMIT 2000",
                )
                .bind(mode)
                .fetch_all(&self.pool)
                .await
                .map_err(|e| BotError::Storage(e.to_string()))?;
                let filtered: Vec<Value> = rows
                    .into_iter()
                    .map(|r| {
                        json!({
                            "id": r.try_get::<i64, _>("id").unwrap_or(0),
                            "transferType": r.try_get::<String, _>("transfer_type").unwrap_or_default(),
                            "asset": r.try_get::<String, _>("asset").unwrap_or_default(),
                            "amount": dec_to_f64(dec_col(&r, "amount")),
                            "balanceAfter": dec_to_f64(dec_col(&r, "balance_after")),
                            "status": r.try_get::<String, _>("status").unwrap_or_default(),
                            "note": r.try_get::<String, _>("note").unwrap_or_default(),
                            "mode": r.try_get::<String, _>("mode").unwrap_or_default(),
                            "tsMs": r.try_get::<i64, _>("ts_ms").unwrap_or(0),
                        })
                    })
                    .collect();
                let total = filtered.len() as i64;
                let items = filtered
                    .into_iter()
                    .skip(offset as usize)
                    .take(ps as usize)
                    .collect();
                Ok((total, items))
            }
            _ => {
                let rows = sqlx::query(
                    "SELECT id, order_id, client_order_id, exchange_trade_id, symbol, side, price, quantity,
                            quote_amount, role, fee, fee_asset, strategy, mode, ts_ms
                     FROM fills WHERE mode = ? ORDER BY ts_ms DESC LIMIT 2000",
                )
                .bind(mode)
                .fetch_all(&self.pool)
                .await
                .map_err(|e| BotError::Storage(e.to_string()))?;
                let filtered: Vec<Value> = rows
                    .into_iter()
                    .filter(|r| {
                        let ts: i64 = r.try_get("ts_ms").unwrap_or(0);
                        let sy: String = r.try_get("symbol").unwrap_or_default();
                        let sd: String = r.try_get("side").unwrap_or_default();
                        let st: String = r.try_get("strategy").unwrap_or_default();
                        if sym_filter.as_deref().is_some_and(|f| !sy.contains(f)) {
                            return false;
                        }
                        if side_filter.as_deref().is_some_and(|f| !sd.eq_ignore_ascii_case(f)) {
                            return false;
                        }
                        if strat_filter.as_deref().is_some_and(|f| st != f) {
                            return false;
                        }
                        if start_ts.is_some_and(|s| ts < s) || end_ts.is_some_and(|e| ts > e) {
                            return false;
                        }
                        if let Some(qf) = &q_filter {
                            let cid: String = r.try_get("client_order_id").unwrap_or_default();
                            let hay = format!("{sy} {st} {cid}").to_ascii_lowercase();
                            if !hay.contains(qf) {
                                return false;
                            }
                        }
                        true
                    })
                    .map(|r| {
                        json!({
                            "id": r.try_get::<i64, _>("id").unwrap_or(0),
                            "orderId": r.try_get::<Option<i64>, _>("order_id").unwrap_or(None),
                            "clientOrderId": r.try_get::<String, _>("client_order_id").unwrap_or_default(),
                            "exchangeTradeId": r.try_get::<String, _>("exchange_trade_id").unwrap_or_default(),
                            "symbol": r.try_get::<String, _>("symbol").unwrap_or_default(),
                            "side": r.try_get::<String, _>("side").unwrap_or_default(),
                            "price": dec_to_f64(dec_col(&r, "price")),
                            "quantity": dec_to_f64(dec_col(&r, "quantity")),
                            "quoteAmount": dec_to_f64(dec_col(&r, "quote_amount")),
                            "role": r.try_get::<String, _>("role").unwrap_or_default(),
                            "fee": dec_to_f64(dec_col(&r, "fee")),
                            "feeAsset": r.try_get::<String, _>("fee_asset").unwrap_or_default(),
                            "strategy": r.try_get::<String, _>("strategy").unwrap_or_default(),
                            "mode": r.try_get::<String, _>("mode").unwrap_or_default(),
                            "tsMs": r.try_get::<i64, _>("ts_ms").unwrap_or(0),
                        })
                    })
                    .collect();
                let total = filtered.len() as i64;
                let items = filtered
                    .into_iter()
                    .skip(offset as usize)
                    .take(ps as usize)
                    .collect();
                Ok((total, items))
            }
        }
    }

    // ==================== Backtest Runs ====================

    #[allow(clippy::too_many_arguments)]
    pub async fn save_backtest_run(
        &self,
        run_id: &str,
        strategy: &str,
        symbol: &str,
        market: &str,
        timeframe: &str,
        config: &Value,
        metrics: &Value,
        result: &Value,
    ) -> BotResult<()> {
        sqlx::query(
            "INSERT OR REPLACE INTO backtest_runs (run_id, strategy, symbol, market, timeframe, config_json, metrics_json, result_json, created_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(run_id)
        .bind(strategy)
        .bind(symbol)
        .bind(market)
        .bind(timeframe)
        .bind(serde_json::to_string(config).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(metrics).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(result).unwrap_or_else(|_| "{}".to_string()))
        .bind(now_ms())
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn list_backtest_runs(&self, limit: i64) -> BotResult<Vec<Value>> {
        let rows = sqlx::query(
            "SELECT run_id, strategy, symbol, market, timeframe, config_json, metrics_json, created_at_ms
             FROM backtest_runs ORDER BY created_at_ms DESC LIMIT ?",
        )
        .bind(limit.clamp(1, 200))
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let cfg_s: String = r
                    .try_get("config_json")
                    .unwrap_or_else(|_| "{}".to_string());
                let met_s: String = r
                    .try_get("metrics_json")
                    .unwrap_or_else(|_| "{}".to_string());
                json!({
                    "runId": r.try_get::<String, _>("run_id").unwrap_or_default(),
                    "strategy": r.try_get::<String, _>("strategy").unwrap_or_default(),
                    "symbol": r.try_get::<String, _>("symbol").unwrap_or_default(),
                    "market": r.try_get::<String, _>("market").unwrap_or_default(),
                    "timeframe": r.try_get::<String, _>("timeframe").unwrap_or_default(),
                    "config": serde_json::from_str::<Value>(&cfg_s).unwrap_or_else(|_| json!({})),
                    "metrics": serde_json::from_str::<Value>(&met_s).unwrap_or_else(|_| json!({})),
                    "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
                })
            })
            .collect())
    }

    pub async fn get_backtest_run(&self, run_id: &str) -> BotResult<Option<Value>> {
        let row = sqlx::query("SELECT result_json FROM backtest_runs WHERE run_id = ?")
            .bind(run_id)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        let Some(r) = row else {
            return Ok(None);
        };
        let raw: String = r
            .try_get("result_json")
            .unwrap_or_else(|_| "{}".to_string());
        Ok(serde_json::from_str(&raw).ok())
    }

    pub async fn delete_backtest_run(&self, run_id: &str) -> BotResult<bool> {
        let res = sqlx::query("DELETE FROM backtest_runs WHERE run_id = ?")
            .bind(run_id)
            .execute(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(res.rows_affected() > 0)
    }

    // ==================== Drift Queries ====================

    pub async fn get_recent_closed_pnls_after(
        &self,
        mode: &str,
        strategy: &str,
        after_ts_ms: i64,
        limit: i64,
    ) -> BotResult<Vec<Value>> {
        let rows = sqlx::query(
            "SELECT entry_price, exit_price, quantity, net_pnl, close_ts_ms, close_reason
             FROM closed_pnl WHERE mode = ? AND strategy = ? AND close_ts_ms > ?
             ORDER BY close_ts_ms DESC LIMIT ?",
        )
        .bind(mode)
        .bind(strategy)
        .bind(after_ts_ms)
        .bind(limit.clamp(1, 200))
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let entry = dec_to_f64(dec_col(&r, "entry_price"));
                let qty = dec_to_f64(dec_col(&r, "quantity"));
                json!({
                    "entryPrice": entry,
                    "exitPrice": dec_to_f64(dec_col(&r, "exit_price")),
                    "quantity": qty,
                    "notional": entry * qty,
                    "netPnl": dec_to_f64(dec_col(&r, "net_pnl")),
                    "closeTsMs": r.try_get::<i64, _>("close_ts_ms").unwrap_or(0),
                    "closeReason": r.try_get::<String, _>("close_reason").unwrap_or_default(),
                })
            })
            .collect())
    }

    pub async fn get_recent_market_slippages(
        &self,
        mode: &str,
        strategy: &str,
        limit: i64,
    ) -> BotResult<Vec<f64>> {
        let rows = sqlx::query(
            "SELECT f.price AS fill_price, o.signal_price AS signal_price
             FROM fills f
             JOIN orders o ON f.client_order_id = o.client_order_id
             WHERE f.mode = ? AND f.strategy = ? AND o.order_type = 'MARKET'
             ORDER BY f.ts_ms DESC LIMIT ?",
        )
        .bind(mode)
        .bind(strategy)
        .bind(limit.clamp(1, 50))
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        let mut out = Vec::new();
        for r in rows {
            let fill = dec_to_f64(dec_col(&r, "fill_price"));
            let sig = dec_to_f64(dec_col(&r, "signal_price"));
            if sig > 0.0 && fill > 0.0 {
                out.push((fill - sig).abs() / sig);
            }
        }
        Ok(out)
    }

    // ==================== Chat Agent Tables ====================

    pub async fn create_chat_thread(
        &self,
        thread_id: &str,
        title: &str,
        context: &Value,
    ) -> BotResult<Value> {
        let ts = now_ms();
        let trimmed: String = title.chars().take(60).collect();
        sqlx::query(
            "INSERT INTO agent_chat_threads (thread_id, title, context_json, created_at_ms, updated_at_ms)
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(thread_id)
        .bind(&trimmed)
        .bind(serde_json::to_string(context).unwrap_or_else(|_| "{}".to_string()))
        .bind(ts)
        .bind(ts)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(json!({
            "threadId": thread_id,
            "title": trimmed,
            "context": context,
            "createdAtTs": ts,
            "updatedAtTs": ts,
        }))
    }

    pub async fn list_chat_threads(&self, limit: i64) -> BotResult<Vec<Value>> {
        let rows = sqlx::query(
            "SELECT thread_id, title, context_json, created_at_ms, updated_at_ms
             FROM agent_chat_threads ORDER BY updated_at_ms DESC LIMIT ?",
        )
        .bind(limit.clamp(1, 100))
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let ctx_s: String = r
                    .try_get("context_json")
                    .unwrap_or_else(|_| "{}".to_string());
                json!({
                    "threadId": r.try_get::<String, _>("thread_id").unwrap_or_default(),
                    "title": r.try_get::<String, _>("title").unwrap_or_default(),
                    "context": serde_json::from_str::<Value>(&ctx_s).unwrap_or_else(|_| json!({})),
                    "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
                    "updatedAtTs": r.try_get::<i64, _>("updated_at_ms").unwrap_or(0),
                })
            })
            .collect())
    }

    pub async fn get_chat_thread(&self, thread_id: &str) -> BotResult<Option<Value>> {
        let row = sqlx::query(
            "SELECT thread_id, title, context_json, created_at_ms, updated_at_ms
             FROM agent_chat_threads WHERE thread_id = ?",
        )
        .bind(thread_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(row.map(|r| {
            let ctx_s: String = r
                .try_get("context_json")
                .unwrap_or_else(|_| "{}".to_string());
            json!({
                "threadId": r.try_get::<String, _>("thread_id").unwrap_or_default(),
                "title": r.try_get::<String, _>("title").unwrap_or_default(),
                "context": serde_json::from_str::<Value>(&ctx_s).unwrap_or_else(|_| json!({})),
                "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
                "updatedAtTs": r.try_get::<i64, _>("updated_at_ms").unwrap_or(0),
            })
        }))
    }

    pub async fn touch_chat_thread(
        &self,
        thread_id: &str,
        title: Option<&str>,
        context: Option<&Value>,
    ) -> BotResult<()> {
        let ts = now_ms();
        match (title, context) {
            (Some(t), Some(c)) => {
                let tr: String = t.chars().take(60).collect();
                sqlx::query(
                    "UPDATE agent_chat_threads SET title = ?, context_json = ?, updated_at_ms = ? WHERE thread_id = ?",
                )
                .bind(tr)
                .bind(serde_json::to_string(c).unwrap_or_else(|_| "{}".to_string()))
                .bind(ts)
                .bind(thread_id)
                .execute(&self.pool)
                .await
            }
            (Some(t), None) => {
                let tr: String = t.chars().take(60).collect();
                sqlx::query(
                    "UPDATE agent_chat_threads SET title = ?, updated_at_ms = ? WHERE thread_id = ?",
                )
                .bind(tr)
                .bind(ts)
                .bind(thread_id)
                .execute(&self.pool)
                .await
            }
            (None, Some(c)) => {
                sqlx::query(
                    "UPDATE agent_chat_threads SET context_json = ?, updated_at_ms = ? WHERE thread_id = ?",
                )
                .bind(serde_json::to_string(c).unwrap_or_else(|_| "{}".to_string()))
                .bind(ts)
                .bind(thread_id)
                .execute(&self.pool)
                .await
            }
            (None, None) => {
                sqlx::query("UPDATE agent_chat_threads SET updated_at_ms = ? WHERE thread_id = ?")
                    .bind(ts)
                    .bind(thread_id)
                    .execute(&self.pool)
                    .await
            }
        }
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn delete_chat_thread(&self, thread_id: &str) -> BotResult<bool> {
        let res = sqlx::query("DELETE FROM agent_chat_threads WHERE thread_id = ?")
            .bind(thread_id)
            .execute(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn add_chat_message(
        &self,
        thread_id: &str,
        role: &str,
        content: &str,
        tool_calls: &[Value],
        metadata: &Value,
        model: &str,
    ) -> BotResult<Value> {
        let ts = now_ms();
        let tc_s = serde_json::to_string(tool_calls).unwrap_or_else(|_| "[]".to_string());
        let meta_s = serde_json::to_string(metadata).unwrap_or_else(|_| "{}".to_string());
        let id = sqlx::query(
            "INSERT INTO agent_chat_messages (thread_id, role, content, tool_calls_json, metadata_json, model, created_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(thread_id)
        .bind(role)
        .bind(content)
        .bind(tc_s)
        .bind(meta_s)
        .bind(model)
        .bind(ts)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?
        .last_insert_rowid();
        Ok(json!({
            "id": id,
            "threadId": thread_id,
            "role": role,
            "content": content,
            "toolCalls": tool_calls,
            "metadata": metadata,
            "model": model,
            "createdAtTs": ts,
        }))
    }

    pub async fn list_chat_messages(&self, thread_id: &str, limit: i64) -> BotResult<Vec<Value>> {
        let rows = sqlx::query(
            "SELECT id, thread_id, role, content, tool_calls_json, metadata_json, model, created_at_ms
             FROM agent_chat_messages WHERE thread_id = ? ORDER BY id ASC LIMIT ?",
        )
        .bind(thread_id)
        .bind(limit.clamp(1, 200))
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let tc_s: String = r.try_get("tool_calls_json").unwrap_or_else(|_| "[]".to_string());
                let meta_s: String = r.try_get("metadata_json").unwrap_or_else(|_| "{}".to_string());
                json!({
                    "id": r.try_get::<i64, _>("id").unwrap_or(0),
                    "threadId": r.try_get::<String, _>("thread_id").unwrap_or_default(),
                    "role": r.try_get::<String, _>("role").unwrap_or_default(),
                    "content": r.try_get::<String, _>("content").unwrap_or_default(),
                    "toolCalls": serde_json::from_str::<Vec<Value>>(&tc_s).unwrap_or_default(),
                    "metadata": serde_json::from_str::<Value>(&meta_s).unwrap_or_else(|_| json!({})),
                    "model": r.try_get::<String, _>("model").unwrap_or_default(),
                    "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
                })
            })
            .collect())
    }

    // ==================== Optimizer Holdout & Sessions ====================

    pub async fn list_holdout_audits_for_overlap(
        &self,
        strategy: &str,
    ) -> BotResult<Vec<(String, String, i64, i64, String)>> {
        let rows = sqlx::query(
            "SELECT dataset_fingerprint, session_id, dev_end_ms, holdout_end_ms, status
             FROM opt_holdout_audits
             WHERE strategy = ? AND status IN ('CONSUMED', 'UNSEALING', 'CONSUMED_ERROR')",
        )
        .bind(strategy)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows
            .into_iter()
            .map(|r| {
                (
                    r.try_get("dataset_fingerprint").unwrap_or_default(),
                    r.try_get("session_id").unwrap_or_default(),
                    r.try_get("dev_end_ms").unwrap_or(0),
                    r.try_get("holdout_end_ms").unwrap_or(0),
                    r.try_get("status").unwrap_or_default(),
                )
            })
            .collect())
    }

    pub async fn get_holdout_audit(&self, fingerprint: &str) -> BotResult<Option<Value>> {
        let row = sqlx::query(
            "SELECT dataset_fingerprint, session_id, strategy, symbols_json, dev_end_ms, holdout_end_ms,
                    status, candidate_trial_id, candidate_params_json, holdout_metrics_json,
                    holdout_stress_json, holdout_equity_json, passed, reject_reasons_json, created_at_ms, unsealed_at_ms
             FROM opt_holdout_audits WHERE dataset_fingerprint = ?",
        )
        .bind(fingerprint)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(row.map(|r| {
            let syms: String = r.try_get("symbols_json").unwrap_or_else(|_| "[]".to_string());
            let cparams: String = r.try_get("candidate_params_json").unwrap_or_else(|_| "{}".to_string());
            let hmet: String = r.try_get("holdout_metrics_json").unwrap_or_else(|_| "{}".to_string());
            let hstr: String = r.try_get("holdout_stress_json").unwrap_or_else(|_| "{}".to_string());
            let heq: String = r.try_get("holdout_equity_json").unwrap_or_else(|_| "[]".to_string());
            let rr: String = r.try_get("reject_reasons_json").unwrap_or_else(|_| "[]".to_string());
            json!({
                "datasetFingerprint": r.try_get::<String, _>("dataset_fingerprint").unwrap_or_default(),
                "sessionId": r.try_get::<String, _>("session_id").unwrap_or_default(),
                "strategy": r.try_get::<String, _>("strategy").unwrap_or_default(),
                "symbols": serde_json::from_str::<Vec<String>>(&syms).unwrap_or_default(),
                "devEndMs": r.try_get::<i64, _>("dev_end_ms").unwrap_or(0),
                "holdoutEndMs": r.try_get::<i64, _>("holdout_end_ms").unwrap_or(0),
                "status": r.try_get::<String, _>("status").unwrap_or_default(),
                "candidateTrialId": r.try_get::<String, _>("candidate_trial_id").unwrap_or_default(),
                "candidateParams": serde_json::from_str::<Value>(&cparams).unwrap_or_else(|_| json!({})),
                "holdoutMetrics": serde_json::from_str::<Value>(&hmet).unwrap_or_else(|_| json!({})),
                "holdoutStress": serde_json::from_str::<Value>(&hstr).unwrap_or_else(|_| json!({})),
                "holdoutEquity": serde_json::from_str::<Vec<Value>>(&heq).unwrap_or_default(),
                "passed": r.try_get::<i64, _>("passed").unwrap_or(0) != 0,
                "rejectReasons": serde_json::from_str::<Vec<String>>(&rr).unwrap_or_default(),
                "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
                "unsealedAtTs": r.try_get::<Option<i64>, _>("unsealed_at_ms").unwrap_or(None),
            })
        }))
    }

    pub async fn create_or_reuse_sealed_audit(
        &self,
        fingerprint: &str,
        session_id: &str,
        strategy: &str,
        symbols: &[String],
        dev_end_ms: i64,
        holdout_end_ms: i64,
    ) -> BotResult<()> {
        let ts = now_ms();
        let existing = self.get_holdout_audit(fingerprint).await?;
        if let Some(ex) = existing {
            let st = ex["status"].as_str().unwrap_or("");
            if st != "SEALED" {
                return Err(BotError::InvalidInput(format!(
                    "该数据集指纹已存在状态为 {st} 的盲测审计记录，禁止覆盖"
                )));
            }
            sqlx::query(
                "UPDATE opt_holdout_audits SET session_id = ?, created_at_ms = ? WHERE dataset_fingerprint = ? AND status = 'SEALED'",
            )
            .bind(session_id)
            .bind(ts)
            .bind(fingerprint)
            .execute(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
            return Ok(());
        }
        sqlx::query(
            "INSERT INTO opt_holdout_audits (dataset_fingerprint, session_id, strategy, symbols_json, dev_end_ms, holdout_end_ms, status, created_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, 'SEALED', ?)",
        )
        .bind(fingerprint)
        .bind(session_id)
        .bind(strategy)
        .bind(serde_json::to_string(symbols).unwrap_or_else(|_| "[]".to_string()))
        .bind(dev_end_ms)
        .bind(holdout_end_ms)
        .bind(ts)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    /// Atomic lock acquisition (P0-06): returns `true` only for the single winning caller.
    pub async fn try_acquire_holdout_unseal(&self, fingerprint: &str) -> BotResult<bool> {
        let res = sqlx::query(
            "UPDATE opt_holdout_audits SET status = 'UNSEALING', unsealed_at_ms = ?
             WHERE dataset_fingerprint = ? AND status = 'SEALED'",
        )
        .bind(now_ms())
        .bind(fingerprint)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(res.rows_affected() == 1)
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn finalize_holdout_audit(
        &self,
        fingerprint: &str,
        status: &str,
        candidate_trial_id: &str,
        candidate_params: &Value,
        holdout_metrics: &Value,
        holdout_stress: &Value,
        holdout_equity: &[Value],
        passed: bool,
        reject_reasons: &[String],
    ) -> BotResult<()> {
        let safe_status = if status == "CONSUMED" {
            "CONSUMED"
        } else {
            "CONSUMED_ERROR"
        };
        sqlx::query(
            "UPDATE opt_holdout_audits SET
               status = ?, candidate_trial_id = ?, candidate_params_json = ?,
               holdout_metrics_json = ?, holdout_stress_json = ?, holdout_equity_json = ?,
               passed = ?, reject_reasons_json = ?
             WHERE dataset_fingerprint = ?",
        )
        .bind(safe_status)
        .bind(candidate_trial_id)
        .bind(serde_json::to_string(candidate_params).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(holdout_metrics).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(holdout_stress).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(holdout_equity).unwrap_or_else(|_| "[]".to_string()))
        .bind(i64::from(passed))
        .bind(serde_json::to_string(reject_reasons).unwrap_or_else(|_| "[]".to_string()))
        .bind(fingerprint)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    // ==================== Strategy Profiles (P1-04 single-ACTIVE) ====================

    pub async fn insert_strategy_profile(&self, p: &Value) -> BotResult<()> {
        sqlx::query(
            "INSERT INTO strategy_profiles (profile_id, strategy, version, status, session_id, trial_id,
                                            dataset_fingerprint, params_json, oos_baseline_json,
                                            holdout_summary_json, sha256, created_at_ms, activated_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(p["profileId"].as_str().unwrap_or(""))
        .bind(p["strategy"].as_str().unwrap_or("s1_donchian"))
        .bind(p["version"].as_i64().unwrap_or(1))
        .bind(p["status"].as_str().unwrap_or("CANDIDATE"))
        .bind(p["sessionId"].as_str().unwrap_or(""))
        .bind(p["trialId"].as_str().unwrap_or(""))
        .bind(p["datasetFingerprint"].as_str().unwrap_or(""))
        .bind(serde_json::to_string(&p["params"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(&p["oosBaseline"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(&p["holdoutSummary"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(p["sha256"].as_str().unwrap_or(""))
        .bind(p["createdAtTs"].as_i64().unwrap_or_else(now_ms))
        .bind(p["activatedAtTs"].as_i64())
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn list_strategy_profiles(&self, strategy: Option<&str>) -> BotResult<Vec<Value>> {
        let rows = if let Some(s) = strategy {
            sqlx::query(
                "SELECT profile_id, strategy, version, status, session_id, trial_id, dataset_fingerprint,
                        params_json, oos_baseline_json, holdout_summary_json, sha256, created_at_ms, activated_at_ms
                 FROM strategy_profiles WHERE strategy = ? ORDER BY created_at_ms DESC",
            )
            .bind(s)
            .fetch_all(&self.pool)
            .await
        } else {
            sqlx::query(
                "SELECT profile_id, strategy, version, status, session_id, trial_id, dataset_fingerprint,
                        params_json, oos_baseline_json, holdout_summary_json, sha256, created_at_ms, activated_at_ms
                 FROM strategy_profiles ORDER BY created_at_ms DESC",
            )
            .fetch_all(&self.pool)
            .await
        }
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows.into_iter().map(Self::row_to_profile_json).collect())
    }

    pub async fn get_strategy_profile(&self, profile_id: &str) -> BotResult<Option<Value>> {
        let row = sqlx::query(
            "SELECT profile_id, strategy, version, status, session_id, trial_id, dataset_fingerprint,
                    params_json, oos_baseline_json, holdout_summary_json, sha256, created_at_ms, activated_at_ms
             FROM strategy_profiles WHERE profile_id = ?",
        )
        .bind(profile_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(row.map(Self::row_to_profile_json))
    }

    fn row_to_profile_json(r: sqlx::sqlite::SqliteRow) -> Value {
        let ps: String = r
            .try_get("params_json")
            .unwrap_or_else(|_| "{}".to_string());
        let ob: String = r
            .try_get("oos_baseline_json")
            .unwrap_or_else(|_| "{}".to_string());
        let hs: String = r
            .try_get("holdout_summary_json")
            .unwrap_or_else(|_| "{}".to_string());
        json!({
            "profileId": r.try_get::<String, _>("profile_id").unwrap_or_default(),
            "strategy": r.try_get::<String, _>("strategy").unwrap_or_default(),
            "version": r.try_get::<i64, _>("version").unwrap_or(1),
            "status": r.try_get::<String, _>("status").unwrap_or_default(),
            "sessionId": r.try_get::<String, _>("session_id").unwrap_or_default(),
            "trialId": r.try_get::<String, _>("trial_id").unwrap_or_default(),
            "datasetFingerprint": r.try_get::<String, _>("dataset_fingerprint").unwrap_or_default(),
            "params": serde_json::from_str::<Value>(&ps).unwrap_or_else(|_| json!({})),
            "oosBaseline": serde_json::from_str::<Value>(&ob).unwrap_or_else(|_| json!({})),
            "holdoutSummary": serde_json::from_str::<Value>(&hs).unwrap_or_else(|_| json!({})),
            "sha256": r.try_get::<String, _>("sha256").unwrap_or_default(),
            "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
            "activatedAtTs": r.try_get::<Option<i64>, _>("activated_at_ms").unwrap_or(None),
        })
    }

    pub async fn mark_profile_active(&self, profile_id: &str, strategy: &str) -> BotResult<()> {
        let ts = now_ms();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        sqlx::query(
            "UPDATE strategy_profiles SET status = 'CANDIDATE' WHERE strategy = ? AND status = 'ACTIVE'",
        )
        .bind(strategy)
        .execute(&mut *tx)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        let res = sqlx::query(
            "UPDATE strategy_profiles SET status = 'ACTIVE', activated_at_ms = ? WHERE profile_id = ?",
        )
        .bind(ts)
        .bind(profile_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        if res.rows_affected() == 0 {
            return Err(BotError::not_found("PROFILE_NOT_FOUND", "参数包不存在"));
        }
        tx.commit()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn count_tables(&self) -> BotResult<i64> {
        sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(1) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
        )
        .fetch_one(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))
    }
}

pub fn parse_decimal_safe(s: &str) -> Decimal {
    Decimal::from_str(s.trim()).unwrap_or(Decimal::ZERO)
}
