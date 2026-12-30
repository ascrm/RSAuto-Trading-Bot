use crate::routes_agent;
use crate::routes_core;
use crate::routes_optimizer;
use crate::state::AppState;
use axum::extract::ws::WebSocketUpgrade;
use axum::extract::State;
use axum::http::{header, HeaderValue, Method};
use axum::response::IntoResponse;
use axum::routing::{delete, get, patch, post};
use axum::Router;
use std::path::Path;
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

async fn ws_upgrade(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    let hub = state.ws_hub.clone();
    ws.on_upgrade(move |socket| hub.handle_socket(socket))
}

pub fn build_router(state: AppState) -> Router {
    let origins = [
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:4173",
        "http://localhost:4173",
        "http://127.0.0.1:8000",
        "http://localhost:8000",
    ]
    .into_iter()
    .filter_map(|o| HeaderValue::from_str(o).ok())
    .collect::<Vec<_>>();

    let cors = CorsLayer::new()
        .allow_origin(origins)
        .allow_credentials(true)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::CONTENT_TYPE,
            header::AUTHORIZATION,
            header::ACCEPT,
            header::ORIGIN,
            header::CACHE_CONTROL,
        ]);

    let api = Router::new()
        // Core 25 routes
        .route("/system/health", get(routes_core::get_health))
        .route("/market/klines", get(routes_core::get_market_klines))
        .route("/market/symbols", get(routes_core::get_market_symbols))
        .route(
            "/market/sync-s2-archive",
            post(routes_core::sync_s2_archive),
        )
        .route(
            "/watchlist",
            get(routes_core::get_watchlist).put(routes_core::put_watchlist),
        )
        .route("/trading/snapshot", get(routes_core::get_trading_snapshot))
        .route(
            "/trading/orders",
            post(routes_core::post_order).delete(routes_core::delete_all_orders),
        )
        .route(
            "/trading/orders/{order_id}",
            delete(routes_core::delete_order),
        )
        .route(
            "/trading/positions/close",
            post(routes_core::close_position),
        )
        .route(
            "/trading/positions/protection",
            post(routes_core::update_protection),
        )
        .route("/strategy/control", post(routes_core::strategy_control))
        .route(
            "/backtest/strategies",
            get(routes_core::get_backtest_strategies),
        )
        .route("/backtest/run", post(routes_core::post_backtest_run))
        .route(
            "/backtest/cancel/{job_id}",
            post(routes_core::cancel_backtest),
        )
        .route("/backtest/history", get(routes_core::get_backtest_history))
        .route(
            "/backtest/history/{run_id}",
            get(routes_core::get_backtest_detail).delete(routes_core::delete_backtest_run),
        )
        .route("/records/summary", get(routes_core::get_records_summary))
        .route("/records/list", get(routes_core::get_records_list))
        .route(
            "/settings",
            get(routes_core::get_settings).put(routes_core::put_settings),
        )
        .route("/settings/audit", get(routes_core::get_settings_audit))
        .route(
            "/settings/test-connection",
            post(routes_core::test_connection),
        )
        .route("/settings/test-llm", post(routes_core::test_llm))
        // Optimizer 11 routes
        .route("/optimizer/meta", get(routes_optimizer::get_optimizer_meta))
        .route(
            "/optimizer/sessions",
            get(routes_optimizer::list_optimizer_sessions)
                .post(routes_optimizer::create_optimizer_session),
        )
        .route(
            "/optimizer/sessions/{session_id}",
            get(routes_optimizer::get_optimizer_session_detail)
                .delete(routes_optimizer::delete_optimizer_session),
        )
        .route(
            "/optimizer/sessions/{session_id}/cancel",
            post(routes_optimizer::cancel_optimizer_session),
        )
        .route(
            "/optimizer/sessions/{session_id}/unseal-holdout",
            post(routes_optimizer::unseal_holdout),
        )
        .route("/optimizer/profiles", get(routes_optimizer::list_profiles))
        .route(
            "/optimizer/profiles/{profile_id}/activate",
            post(routes_optimizer::activate_profile),
        )
        .route("/optimizer/drift", get(routes_optimizer::get_drift))
        .route(
            "/optimizer/drift/reset",
            post(routes_optimizer::reset_drift),
        )
        // Agent 8 routes
        .route(
            "/agent/threads",
            get(routes_agent::list_threads).post(routes_agent::create_thread),
        )
        .route(
            "/agent/threads/{thread_id}",
            patch(routes_agent::patch_thread).delete(routes_agent::delete_thread),
        )
        .route(
            "/agent/threads/{thread_id}/link-session",
            post(routes_agent::link_session),
        )
        .route(
            "/agent/threads/{thread_id}/messages",
            get(routes_agent::list_messages),
        )
        .route("/agent/chat", post(routes_agent::chat_non_stream))
        .route("/agent/chat/stream", post(routes_agent::chat_stream));

    let mut router = Router::new()
        .nest("/api/v1", api)
        .route("/ws", get(ws_upgrade))
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    let dist_dir = Path::new("frontend/dist");
    if dist_dir.exists() {
        let index_file = dist_dir.join("index.html");
        let serve = ServeDir::new(dist_dir).not_found_service(ServeFile::new(index_file));
        router = router.fallback_service(serve);
    }

    router
}
