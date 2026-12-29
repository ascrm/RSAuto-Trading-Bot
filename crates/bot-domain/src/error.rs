use serde_json::{json, Value};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum BotError {
    #[error("{message}")]
    Api {
        status: u16,
        code: String,
        message: String,
        detail: Value,
    },

    #[error("数据库错误: {0}")]
    Storage(String),

    #[error("外部请求错误: {0}")]
    Http(String),

    #[error("参数无效: {0}")]
    InvalidInput(String),

    #[error("未找到资源: {0}")]
    NotFound(String),

    #[error("锁箱已锁定: {0}")]
    VaultLocked(String),

    #[error("参数包签名校验失败: {0}")]
    ProfileTampered(String),

    #[error("内部错误: {0}")]
    Internal(String),
}

impl BotError {
    pub fn api(status: u16, code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::Api {
            status,
            code: code.into(),
            message: message.into(),
            detail: json!({}),
        }
    }

    pub fn api_detail(
        status: u16,
        code: impl Into<String>,
        message: impl Into<String>,
        detail: Value,
    ) -> Self {
        Self::Api {
            status,
            code: code.into(),
            message: message.into(),
            detail,
        }
    }

    pub fn bad_request(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::api(400, code, message)
    }

    pub fn forbidden(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::api(403, code, message)
    }

    pub fn not_found(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::api(404, code, message)
    }

    pub fn gateway_timeout(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::api(504, code, message)
    }

    pub fn bad_gateway(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::api(502, code, message)
    }

    pub fn status_code(&self) -> u16 {
        match self {
            Self::Api { status, .. } => *status,
            Self::InvalidInput(_) => 400,
            Self::NotFound(_) => 404,
            Self::VaultLocked(_) | Self::ProfileTampered(_) => 403,
            Self::Http(_) => 502,
            Self::Storage(_) | Self::Internal(_) => 500,
        }
    }

    pub fn error_code(&self) -> String {
        match self {
            Self::Api { code, .. } => code.clone(),
            Self::InvalidInput(_) => "INVALID_INPUT".to_string(),
            Self::NotFound(_) => "NOT_FOUND".to_string(),
            Self::VaultLocked(_) => "HOLDOUT_VAULT_LOCKED".to_string(),
            Self::ProfileTampered(_) => "PROFILE_TAMPERED".to_string(),
            Self::Http(_) => "UPSTREAM_ERROR".to_string(),
            Self::Storage(_) => "STORAGE_ERROR".to_string(),
            Self::Internal(_) => "INTERNAL_ERROR".to_string(),
        }
    }

    pub fn detail(&self) -> Value {
        match self {
            Self::Api { detail, .. } => detail.clone(),
            _ => json!({}),
        }
    }
}

pub type BotResult<T> = Result<T, BotError>;
