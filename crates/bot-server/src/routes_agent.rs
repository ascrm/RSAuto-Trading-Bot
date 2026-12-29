use crate::error::{ApiResult, AppError, ValidJson, ValidQuery};
use crate::state::AppState;
use axum::extract::{Path, State};
use axum::http::{header, HeaderValue};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::IntoResponse;
use axum::Json;
use bot_domain::dto::{
    AgentChatRequest, CreateAgentThreadRequest, LinkSessionRequest, PatchAgentThreadRequest,
};
use bot_optimizer::sanitize_chat_context;
use serde::Deserialize;
use serde_json::{json, Value};
use std::convert::Infallible;
use tokio_stream::wrappers::ReceiverStream;
use tokio_stream::StreamExt;
use uuid::Uuid;

#[derive(Deserialize)]
pub struct ThreadLimitQuery {
    #[serde(default = "def_30")]
    pub limit: i64,
}
fn def_30() -> i64 {
    30
}

#[derive(Deserialize)]
pub struct MsgLimitQuery {
    #[serde(default = "def_80")]
    pub limit: i64,
}
fn def_80() -> i64 {
    80
}

// 37. GET /api/v1/agent/threads
pub async fn list_threads(
    State(state): State<AppState>,
    ValidQuery(q): ValidQuery<ThreadLimitQuery>,
) -> ApiResult<Json<Value>> {
    let list = state.repo.list_chat_threads(q.limit).await?;
    Ok(Json(Value::Array(list)))
}

// 38. POST /api/v1/agent/threads
pub async fn create_thread(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<CreateAgentThreadRequest>,
) -> ApiResult<Json<Value>> {
    let tid = format!("thr_{}", &Uuid::new_v4().simple().to_string()[..12]);
    let title = if req.title.trim().is_empty() {
        "新量化对话"
    } else {
        req.title.trim()
    };
    let ctx = sanitize_chat_context(&req.context);
    let created = state.repo.create_chat_thread(&tid, title, &ctx).await?;
    Ok(Json(created))
}

// 39. PATCH /api/v1/agent/threads/{thread_id}
pub async fn patch_thread(
    State(state): State<AppState>,
    Path(thread_id): Path<String>,
    ValidJson(req): ValidJson<PatchAgentThreadRequest>,
) -> ApiResult<Json<Value>> {
    if state.repo.get_chat_thread(&thread_id).await?.is_none() {
        return Err(AppError::not_found("THREAD_NOT_FOUND", "对话线程不存在"));
    }
    let title_opt = match req.title.as_deref() {
        Some(t) => {
            let trimmed = t.trim();
            if trimmed.is_empty() {
                return Err(AppError::bad_request("INVALID_TITLE", "线程标题不能为空"));
            }
            Some(trimmed.to_string())
        }
        None => None,
    };
    let ctx_opt = req.context.as_ref().map(sanitize_chat_context);
    state
        .repo
        .touch_chat_thread(&thread_id, title_opt.as_deref(), ctx_opt.as_ref())
        .await?;
    let updated = state
        .repo
        .get_chat_thread(&thread_id)
        .await?
        .ok_or_else(|| AppError::not_found("THREAD_NOT_FOUND", "对话线程不存在"))?;
    Ok(Json(updated))
}

// 40. DELETE /api/v1/agent/threads/{thread_id}
pub async fn delete_thread(
    State(state): State<AppState>,
    Path(thread_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let deleted = state.repo.delete_chat_thread(&thread_id).await?;
    Ok(Json(json!({"deleted": deleted, "threadId": thread_id})))
}

// 41. POST /api/v1/agent/threads/{thread_id}/link-session
pub async fn link_session(
    State(state): State<AppState>,
    Path(thread_id): Path<String>,
    ValidJson(req): ValidJson<LinkSessionRequest>,
) -> ApiResult<Json<Value>> {
    let sid = req.session_id.trim();
    if sid.is_empty() || sid.len() > 80 {
        return Err(AppError::bad_request("INVALID_SESSION_ID", "会话 ID 无效"));
    }
    let (thread, card_msg) = state
        .repo
        .link_session_to_chat_thread(
            &thread_id,
            sid,
            req.append_card,
            &req.card_type,
            &req.summary,
        )
        .await?;
    Ok(Json(json!({"thread": thread, "cardMessage": card_msg})))
}

// 42. GET /api/v1/agent/threads/{thread_id}/messages
pub async fn list_messages(
    State(state): State<AppState>,
    Path(thread_id): Path<String>,
    ValidQuery(q): ValidQuery<MsgLimitQuery>,
) -> ApiResult<Json<Value>> {
    if state.repo.get_chat_thread(&thread_id).await?.is_none() {
        return Err(AppError::not_found("THREAD_NOT_FOUND", "对话线程不存在"));
    }
    let msgs = state.repo.list_chat_messages(&thread_id, q.limit).await?;
    Ok(Json(Value::Array(msgs)))
}

// 43. POST /api/v1/agent/chat
pub async fn chat_non_stream(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<AgentChatRequest>,
) -> ApiResult<Json<Value>> {
    if req.message.trim().is_empty() {
        return Err(AppError::bad_request("EMPTY_MESSAGE", "消息内容不能为空"));
    }
    let res = state
        .chat_agent
        .chat(req.thread_id.as_deref(), &req.message, &req.context)
        .await?;
    Ok(Json(res))
}

// 44. POST /api/v1/agent/chat/stream (SSE with all 8 event types)
pub async fn chat_stream(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<AgentChatRequest>,
) -> Result<impl IntoResponse, AppError> {
    if req.message.trim().is_empty() {
        return Err(AppError::bad_request("EMPTY_MESSAGE", "消息内容不能为空"));
    }
    let rx = state
        .chat_agent
        .clone()
        .spawn_stream(req.thread_id, req.message, req.context)
        .await?;
    let stream = ReceiverStream::new(rx).map(|ev| -> Result<Event, Infallible> {
        let data = serde_json::to_string(&ev.data).unwrap_or_else(|_| "{}".to_string());
        Ok(Event::default().event(ev.event).data(data))
    });

    let mut resp = Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response();
    let hdrs = resp.headers_mut();
    hdrs.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    hdrs.insert(header::CONNECTION, HeaderValue::from_static("keep-alive"));
    hdrs.insert("x-accel-buffering", HeaderValue::from_static("no"));
    Ok(resp)
}
