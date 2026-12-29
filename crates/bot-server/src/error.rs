use axum::extract::rejection::{JsonRejection, QueryRejection};
use axum::extract::{FromRequest, FromRequestParts, Request};
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use bot_domain::error::BotError;
use bot_domain::redact_text;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};

#[derive(Debug)]
pub struct AppError {
    pub status: StatusCode,
    pub code: String,
    pub message: String,
    pub detail: Value,
}

impl AppError {
    pub fn new(status: u16, code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            code: code.into(),
            message: redact_text(&message.into()),
            detail: json!({}),
        }
    }

    pub fn with_detail(
        status: u16,
        code: impl Into<String>,
        message: impl Into<String>,
        detail: Value,
    ) -> Self {
        Self {
            status: StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            code: code.into(),
            message: redact_text(&message.into()),
            detail,
        }
    }

    pub fn bad_request(code: impl Into<String>, msg: impl Into<String>) -> Self {
        Self::new(400, code, msg)
    }

    pub fn forbidden(code: impl Into<String>, msg: impl Into<String>) -> Self {
        Self::new(403, code, msg)
    }

    pub fn not_found(code: impl Into<String>, msg: impl Into<String>) -> Self {
        Self::new(404, code, msg)
    }

    pub fn bad_gateway(code: impl Into<String>, msg: impl Into<String>) -> Self {
        Self::new(502, code, msg)
    }

    pub fn gateway_timeout(code: impl Into<String>, msg: impl Into<String>) -> Self {
        Self::new(504, code, msg)
    }

    pub fn internal(msg: impl Into<String>) -> Self {
        Self::new(500, "INTERNAL_ERROR", msg)
    }

    pub fn from_engine_reply(code: &str, msg: &str) -> Self {
        let status = match code {
            "ENGINE_TIMEOUT" => 504,
            "PROFILE_TAMPERED" => 403,
            _ => 400,
        };
        let eff_code = if code.is_empty() {
            "ENGINE_REJECTED"
        } else {
            code
        };
        Self::new(status, eff_code, msg)
    }
}

impl From<BotError> for AppError {
    fn from(err: BotError) -> Self {
        Self::with_detail(
            err.status_code(),
            err.error_code(),
            err.to_string(),
            err.detail(),
        )
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let body = json!({
            "code": self.code,
            "message": self.message,
            "detail": self.detail,
        });
        (self.status, Json(body)).into_response()
    }
}

/// Custom JSON extractor normalizing deserialization failures to HTTP 422 `VALIDATION_ERROR` (P1-07).
pub struct ValidJson<T>(pub T);

impl<S, T> FromRequest<S> for ValidJson<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        match Json::<T>::from_request(req, state).await {
            Ok(Json(v)) => Ok(ValidJson(v)),
            Err(rej) => {
                let msg = match rej {
                    JsonRejection::JsonDataError(e) => {
                        format!("请求参数校验失败: {}", redact_text(&e.body_text()))
                    }
                    JsonRejection::JsonSyntaxError(e) => {
                        format!("JSON 语法错误: {}", redact_text(&e.body_text()))
                    }
                    other => format!("请求体解析失败: {}", redact_text(&other.body_text())),
                };
                Err(AppError::with_detail(
                    422,
                    "VALIDATION_ERROR",
                    msg.clone(),
                    json!({"errors": [{"msg": msg}]}),
                ))
            }
        }
    }
}

pub struct ValidQuery<T>(pub T);

impl<S, T> FromRequestParts<S> for ValidQuery<T>
where
    T: DeserializeOwned + Send,
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        match axum::extract::Query::<T>::from_request_parts(parts, state).await {
            Ok(axum::extract::Query(v)) => Ok(ValidQuery(v)),
            Err(rej) => {
                let msg = match rej {
                    QueryRejection::FailedToDeserializeQueryString(e) => {
                        format!("查询参数校验失败: {}", redact_text(&e.body_text()))
                    }
                    other => format!("查询参数无效: {}", redact_text(&other.body_text())),
                };
                Err(AppError::with_detail(
                    422,
                    "VALIDATION_ERROR",
                    msg.clone(),
                    json!({"errors": [{"msg": msg}]}),
                ))
            }
        }
    }
}

pub type ApiResult<T> = Result<T, AppError>;
