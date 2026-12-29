#![allow(clippy::unwrap_used, clippy::expect_used)]

use bot_storage::{MarketDataStore, SqliteRepository};
use std::path::PathBuf;

#[tokio::test]
async fn sqlite_26_tables_and_core_constraints() {
    let repo = SqliteRepository::connect_in_memory().await.unwrap();
    let cnt = repo.count_tables().await.unwrap();
    assert_eq!(cnt, 26, "expected exactly 26 tables, got {cnt}");

    // Holdout atomic unseal lock
    repo.create_or_reuse_sealed_audit(
        "fp_test_1",
        "sess_1",
        "s1_donchian",
        &[
            "ETHUSDT".to_string(),
            "SOLUSDT".to_string(),
            "BNBUSDT".to_string(),
        ],
        1_000_000,
        2_000_000,
    )
    .await
    .unwrap();
    assert!(repo.try_acquire_holdout_unseal("fp_test_1").await.unwrap());
    assert!(!repo.try_acquire_holdout_unseal("fp_test_1").await.unwrap());

    // Partial unique index on fills
    let f = bot_storage::FillInsert {
        order_id: None,
        client_order_id: "c1".to_string(),
        exchange_trade_id: "tr_1".to_string(),
        symbol: "ETHUSDT".to_string(),
        side: "BUY".to_string(),
        price: "3000".parse().unwrap(),
        quantity: "0.1".parse().unwrap(),
        quote_amount: "300".parse().unwrap(),
        role: "TAKER".to_string(),
        fee: "0.15".parse().unwrap(),
        fee_asset: "USDT".to_string(),
        strategy: "s1_donchian".to_string(),
        mode: "PAPER".to_string(),
        ts_ms: 1_700_000_000_000,
    };
    assert!(repo.insert_fill_idempotent(&f).await.unwrap());
    assert!(!repo.insert_fill_idempotent(&f).await.unwrap());
}

#[test]
fn reads_all_412_parquet_files() {
    let market_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../data/market");
    let store = MarketDataStore::new(market_dir);
    let total = store.count_parquet_files();
    assert_eq!(
        total, 412,
        "expected 412 parquet files in data/market, got {total}"
    );

    let klines = store
        .load_klines("ETHUSDT", "1h", 0, 9_999_999_999_999, "futures")
        .unwrap();
    assert!(
        klines.len() > 8000,
        "expected >8000 ETHUSDT 1h bars, got {}",
        klines.len()
    );

    let (oi, ratio, fund) = store
        .load_derivatives("ETHUSDT", 0, 9_999_999_999_999)
        .unwrap();
    assert!(!oi.is_empty());
    assert!(!ratio.is_empty());
    assert!(!fund.is_empty());
}
