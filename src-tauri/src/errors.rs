use serde::Serialize;
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum AppError {
    Internal { message: String },
    InvalidRequest { message: String },
}

impl AppError {
    pub fn internal(message: impl Into<String>) -> Self {
        Self::Internal {
            message: message.into(),
        }
    }

    pub fn invalid_request(message: impl Into<String>) -> Self {
        Self::InvalidRequest {
            message: message.into(),
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Internal { message } | Self::InvalidRequest { message } => {
                formatter.write_str(message)
            }
        }
    }
}

impl std::error::Error for AppError {}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn internal_error_serializes_with_code_and_message() {
        let error = AppError::internal("backend unavailable");
        let serialized = serde_json::to_value(error).expect("error should serialize");

        assert_eq!(
            serialized,
            serde_json::json!({
                "code": "internal",
                "message": "backend unavailable",
            })
        );
    }

    #[test]
    fn invalid_request_error_serializes_with_snake_case_code() {
        let error = AppError::invalid_request("root is required");
        let serialized = serde_json::to_value(error).expect("error should serialize");

        assert_eq!(
            serialized,
            serde_json::json!({
                "code": "invalid_request",
                "message": "root is required",
            })
        );
    }

    #[test]
    fn display_returns_message() {
        assert_eq!(
            AppError::internal("something failed").to_string(),
            "something failed"
        );
    }
}
