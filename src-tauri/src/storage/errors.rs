use crate::errors::AppError;
use std::fmt;

#[derive(Debug)]
pub enum StorageError {
    Database(String),
    InvalidQuery(String),
    CorruptData(String),
    UnsupportedSchema(String),
}

impl std::error::Error for StorageError {}

impl fmt::Display for StorageError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(message) => write!(formatter, "Database error: {message}"),
            Self::InvalidQuery(message) => write!(formatter, "Invalid query: {message}"),
            Self::CorruptData(message) => write!(formatter, "Corrupt stored data: {message}"),
            Self::UnsupportedSchema(message) => {
                write!(formatter, "Unsupported database schema: {message}")
            }
        }
    }
}

impl From<rusqlite::Error> for StorageError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error.to_string())
    }
}

impl From<serde_json::Error> for StorageError {
    fn from(error: serde_json::Error) -> Self {
        Self::CorruptData(error.to_string())
    }
}

impl From<StorageError> for AppError {
    fn from(error: StorageError) -> Self {
        match error {
            StorageError::InvalidQuery(message) => Self::invalid_request(message),
            StorageError::Database(message) => Self::internal(format!("Storage error: {message}")),
            StorageError::CorruptData(message) => {
                Self::internal(format!("Stored data could not be parsed: {message}"))
            }
            StorageError::UnsupportedSchema(message) => Self::internal(format!(
                "Database schema version is not supported: {message}"
            )),
        }
    }
}

pub type StorageResult<T> = Result<T, StorageError>;
