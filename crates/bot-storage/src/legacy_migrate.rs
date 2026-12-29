use crate::sqlite_repo::SqliteRepository;
use bot_domain::decimal_util::{dec_from_f64, format_decimal_norm};
use bot_domain::error::{BotError, BotResult};
use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};
use std::path::Path;
use std::str::FromStr;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MigrationReport {
    pub migrated_tables: Vec<(String, usize)>,
    pub skipped_rows: usize,
}

fn norm_col_text(row: &sqlx::sqlite::SqliteRow, col: &str) -> String {
    if let Ok(s) = row.try_get::<String, _>(col) {
        if let Ok(d) = rust_decimal::Decimal::from_str(s.trim()) {
            return format_decimal_norm(d);
        }
        if let Ok(f) = s.trim().parse::<f64>() {
            if f.is_finite() {
                return format_decimal_norm(dec_from_f64(f));
            }
        }
        return "0".to_string();
    }
    if let Ok(f) = row.try_get::<f64, _>(col) {
        return format_decimal_norm(dec_from_f64(f));
    }
    if let Ok(i) = row.try_get::<i64, _>(col) {
        return i.to_string();
    }
    "0".to_string()
}

async fn table_exists(pool: &SqlitePool, table: &str) -> bool {
    sqlx::query_scalar::<_, i64>("SELECT COUNT(1) FROM sqlite_master WHERE type='table' AND name=?")
        .bind(table)
        .fetch_one(pool)
        .await
        .unwrap_or(0)
        > 0
}

pub async fn migrate_legacy_db(
    from_path: &Path,
    to_repo: &SqliteRepository,
    scope: &str,
) -> BotResult<MigrationReport> {
    if !from_path.exists() {
        return Err(BotError::NotFound(format!(
            "旧数据库文件不存在: {}",
            from_path.display()
        )));
    }
    let opts = SqliteConnectOptions::new()
        .filename(from_path)
        .read_only(true);
    let src = SqlitePoolOptions::new()
        .max_connections(2)
        .connect_with(opts)
        .await
        .map_err(|e| BotError::Storage(format!("打开旧库失败: {e}")))?;

    let scope_lower = scope.trim().to_ascii_lowercase();
    let all = scope_lower == "all" || scope_lower.is_empty();
    let want_config = all || scope_lower.contains("config");
    let want_watchlist = all || scope_lower.contains("watchlist");
    let dst = to_repo.pool();
    let mut report = MigrationReport::default();

    if want_config && table_exists(&src, "bot_settings").await {
        let rows = sqlx::query("SELECT id, config_json, updated_at_ms FROM bot_settings")
            .fetch_all(&src)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        let mut count = 0;
        for r in rows {
            let id: i64 = r.try_get("id").unwrap_or(1);
            if id != 1 {
                report.skipped_rows += 1;
                continue;
            }
            let cfg_json: String = r.try_get("config_json").unwrap_or_default();
            let updated: i64 = r.try_get("updated_at_ms").unwrap_or(0);
            sqlx::query(
                "INSERT INTO bot_settings (id, config_json, updated_at_ms) VALUES (1, ?, ?)
                 ON CONFLICT(id) DO UPDATE SET config_json=excluded.config_json, updated_at_ms=excluded.updated_at_ms",
            )
            .bind(cfg_json)
            .bind(updated)
            .execute(dst)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
            count += 1;
        }
        report
            .migrated_tables
            .push(("bot_settings".to_string(), count));
    }

    if want_watchlist {
        for tbl in [
            "watchlist_groups",
            "watchlist_items",
            "watchlist_group_items",
            "watchlist_tags",
        ] {
            if !table_exists(&src, tbl).await {
                continue;
            }
            let count = match tbl {
                "watchlist_groups" => {
                    let rows = sqlx::query(
                        "SELECT id, name, is_default, sort_order, updated_at_ms FROM watchlist_groups",
                    )
                    .fetch_all(&src)
                    .await
                    .unwrap_or_default();
                    let mut n = 0;
                    for r in rows {
                        let _ = sqlx::query(
                            "INSERT OR REPLACE INTO watchlist_groups (id, name, is_default, sort_order, updated_at_ms)
                             VALUES (?, ?, ?, ?, ?)",
                        )
                        .bind(r.try_get::<String, _>("id").unwrap_or_default())
                        .bind(r.try_get::<String, _>("name").unwrap_or_default())
                        .bind(r.try_get::<i64, _>("is_default").unwrap_or(0))
                        .bind(r.try_get::<i64, _>("sort_order").unwrap_or(0))
                        .bind(r.try_get::<i64, _>("updated_at_ms").unwrap_or(0))
                        .execute(dst)
                        .await;
                        n += 1;
                    }
                    n
                }
                "watchlist_items" => {
                    let rows = sqlx::query(
                        "SELECT symbol, market, label, tag_ids_json, added_at_ts, sort_order, updated_at_ms FROM watchlist_items",
                    )
                    .fetch_all(&src)
                    .await
                    .unwrap_or_default();
                    let mut n = 0;
                    for r in rows {
                        let _ = sqlx::query(
                            "INSERT OR REPLACE INTO watchlist_items (symbol, market, label, tag_ids_json, added_at_ts, sort_order, updated_at_ms)
                             VALUES (?, ?, ?, ?, ?, ?, ?)",
                        )
                        .bind(r.try_get::<String, _>("symbol").unwrap_or_default())
                        .bind(r.try_get::<String, _>("market").unwrap_or_else(|_| "futures".to_string()))
                        .bind(r.try_get::<String, _>("label").unwrap_or_default())
                        .bind(r.try_get::<String, _>("tag_ids_json").unwrap_or_else(|_| "[]".to_string()))
                        .bind(r.try_get::<i64, _>("added_at_ts").unwrap_or(0))
                        .bind(r.try_get::<i64, _>("sort_order").unwrap_or(0))
                        .bind(r.try_get::<i64, _>("updated_at_ms").unwrap_or(0))
                        .execute(dst)
                        .await;
                        n += 1;
                    }
                    n
                }
                "watchlist_group_items" => {
                    let rows = sqlx::query(
                        "SELECT group_id, symbol, market, sort_order FROM watchlist_group_items",
                    )
                    .fetch_all(&src)
                    .await
                    .unwrap_or_default();
                    let mut n = 0;
                    for r in rows {
                        let res = sqlx::query(
                            "INSERT OR REPLACE INTO watchlist_group_items (group_id, symbol, market, sort_order)
                             VALUES (?, ?, ?, ?)",
                        )
                        .bind(r.try_get::<String, _>("group_id").unwrap_or_default())
                        .bind(r.try_get::<String, _>("symbol").unwrap_or_default())
                        .bind(r.try_get::<String, _>("market").unwrap_or_else(|_| "futures".to_string()))
                        .bind(r.try_get::<i64, _>("sort_order").unwrap_or(0))
                        .execute(dst)
                        .await;
                        if res.is_ok() {
                            n += 1;
                        } else {
                            report.skipped_rows += 1;
                        }
                    }
                    n
                }
                "watchlist_tags" => {
                    let rows = sqlx::query(
                        "SELECT id, name, color, sort_order, updated_at_ms FROM watchlist_tags",
                    )
                    .fetch_all(&src)
                    .await
                    .unwrap_or_default();
                    let mut n = 0;
                    for r in rows {
                        let _ = sqlx::query(
                            "INSERT OR REPLACE INTO watchlist_tags (id, name, color, sort_order, updated_at_ms)
                             VALUES (?, ?, ?, ?, ?)",
                        )
                        .bind(r.try_get::<String, _>("id").unwrap_or_default())
                        .bind(r.try_get::<String, _>("name").unwrap_or_default())
                        .bind(r.try_get::<String, _>("color").unwrap_or_else(|_| "blue".to_string()))
                        .bind(r.try_get::<i64, _>("sort_order").unwrap_or(0))
                        .bind(r.try_get::<i64, _>("updated_at_ms").unwrap_or(0))
                        .execute(dst)
                        .await;
                        n += 1;
                    }
                    n
                }
                _ => 0,
            };
            report.migrated_tables.push((tbl.to_string(), count));
        }
    }

    if all && table_exists(&src, "orders").await {
        let rows = sqlx::query(
            "SELECT client_order_id, exchange_order_id, symbol, side, order_type, price, quantity, filled_qty, status, reduce_only, strategy, reason, mode, created_at_ms, updated_at_ms FROM orders",
        )
        .fetch_all(&src)
        .await
        .unwrap_or_default();
        let mut n = 0;
        for r in rows {
            let res = sqlx::query(
                "INSERT OR IGNORE INTO orders (client_order_id, exchange_order_id, symbol, side, order_type, price, signal_price, quantity, filled_qty, sl_price, tp_price, meta_json, status, reduce_only, strategy, reason, mode, created_at_ms, updated_at_ms)
                 VALUES (?, ?, ?, ?, ?, ?, '0', ?, ?, '0', '0', '{}', ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(r.try_get::<String, _>("client_order_id").unwrap_or_default())
            .bind(r.try_get::<String, _>("exchange_order_id").unwrap_or_default())
            .bind(r.try_get::<String, _>("symbol").unwrap_or_default())
            .bind(r.try_get::<String, _>("side").unwrap_or_default())
            .bind(r.try_get::<String, _>("order_type").unwrap_or_default())
            .bind(norm_col_text(&r, "price"))
            .bind(norm_col_text(&r, "quantity"))
            .bind(norm_col_text(&r, "filled_qty"))
            .bind(r.try_get::<String, _>("status").unwrap_or_default())
            .bind(r.try_get::<i64, _>("reduce_only").unwrap_or(0))
            .bind(r.try_get::<String, _>("strategy").unwrap_or_default())
            .bind(r.try_get::<String, _>("reason").unwrap_or_default())
            .bind(r.try_get::<String, _>("mode").unwrap_or_else(|_| "PAPER".to_string()))
            .bind(r.try_get::<i64, _>("created_at_ms").unwrap_or(0))
            .bind(r.try_get::<i64, _>("updated_at_ms").unwrap_or(0))
            .execute(dst)
            .await;
            if res.is_ok() {
                n += 1;
            } else {
                report.skipped_rows += 1;
            }
        }
        report.migrated_tables.push(("orders".to_string(), n));
    }

    if all && table_exists(&src, "closed_pnl").await {
        let rows = sqlx::query(
            "SELECT symbol, side, strategy, open_ts_ms, close_ts_ms, hold_sec, entry_price, exit_price, quantity, gross_pnl, fee_total, net_pnl, return_pct, close_reason, mode FROM closed_pnl",
        )
        .fetch_all(&src)
        .await
        .unwrap_or_default();
        let mut n = 0;
        for r in rows {
            let res = sqlx::query(
                "INSERT INTO closed_pnl (symbol, side, strategy, open_ts_ms, close_ts_ms, hold_sec, entry_price, exit_price, quantity, gross_pnl, fee_total, net_pnl, return_pct, close_reason, mode)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(r.try_get::<String, _>("symbol").unwrap_or_default())
            .bind(r.try_get::<String, _>("side").unwrap_or_default())
            .bind(r.try_get::<String, _>("strategy").unwrap_or_default())
            .bind(r.try_get::<i64, _>("open_ts_ms").unwrap_or(0))
            .bind(r.try_get::<i64, _>("close_ts_ms").unwrap_or(0))
            .bind(r.try_get::<i64, _>("hold_sec").unwrap_or(0))
            .bind(norm_col_text(&r, "entry_price"))
            .bind(norm_col_text(&r, "exit_price"))
            .bind(norm_col_text(&r, "quantity"))
            .bind(norm_col_text(&r, "gross_pnl"))
            .bind(norm_col_text(&r, "fee_total"))
            .bind(norm_col_text(&r, "net_pnl"))
            .bind(norm_col_text(&r, "return_pct"))
            .bind(r.try_get::<String, _>("close_reason").unwrap_or_default())
            .bind(r.try_get::<String, _>("mode").unwrap_or_else(|_| "PAPER".to_string()))
            .execute(dst)
            .await;
            if res.is_ok() {
                n += 1;
            } else {
                report.skipped_rows += 1;
            }
        }
        report.migrated_tables.push(("closed_pnl".to_string(), n));
    }

    if all && table_exists(&src, "fills").await {
        let rows = sqlx::query(
            "SELECT order_id, client_order_id, exchange_trade_id, symbol, side, price, quantity, quote_amount, role, fee, fee_asset, strategy, mode, ts_ms FROM fills",
        )
        .fetch_all(&src)
        .await
        .unwrap_or_default();
        let mut n = 0;
        for r in rows {
            let res = sqlx::query(
                "INSERT OR IGNORE INTO fills (order_id, client_order_id, exchange_trade_id, symbol, side, price, quantity, quote_amount, role, fee, fee_asset, strategy, mode, ts_ms)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(r.try_get::<Option<i64>, _>("order_id").unwrap_or(None))
            .bind(r.try_get::<String, _>("client_order_id").unwrap_or_default())
            .bind(r.try_get::<String, _>("exchange_trade_id").unwrap_or_default())
            .bind(r.try_get::<String, _>("symbol").unwrap_or_default())
            .bind(r.try_get::<String, _>("side").unwrap_or_default())
            .bind(norm_col_text(&r, "price"))
            .bind(norm_col_text(&r, "quantity"))
            .bind(norm_col_text(&r, "quote_amount"))
            .bind(r.try_get::<String, _>("role").unwrap_or_else(|_| "TAKER".to_string()))
            .bind(norm_col_text(&r, "fee"))
            .bind(r.try_get::<String, _>("fee_asset").unwrap_or_else(|_| "USDT".to_string()))
            .bind(r.try_get::<String, _>("strategy").unwrap_or_default())
            .bind(r.try_get::<String, _>("mode").unwrap_or_else(|_| "PAPER".to_string()))
            .bind(r.try_get::<i64, _>("ts_ms").unwrap_or(0))
            .execute(dst)
            .await;
            if res.is_ok() {
                n += 1;
            } else {
                report.skipped_rows += 1;
            }
        }
        report.migrated_tables.push(("fills".to_string(), n));
    }

    src.close().await;
    Ok(report)
}
