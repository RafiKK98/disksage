use crate::errors::AppError;
use std::fmt;
use std::path::PathBuf;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScanError {
    EmptyRoot,
    RootNotFound { path: PathBuf },
    RootIsSymlink { path: PathBuf },
    RootNotDirectory { path: PathBuf },
    RootUnavailable { path: PathBuf, message: String },
    CanonicalizeRoot { path: PathBuf, message: String },
    WorkerSetup { message: String },
}

impl fmt::Display for ScanError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EmptyRoot => formatter.write_str("No folder was selected for scanning."),
            Self::RootNotFound { path } => {
                write!(
                    formatter,
                    "The selected folder no longer exists: {}",
                    path.display()
                )
            }
            Self::RootIsSymlink { path } => write!(
                formatter,
                "The selected folder is a symbolic link or reparse point: {}",
                path.display()
            ),
            Self::RootNotDirectory { path } => write!(
                formatter,
                "The selected path is not a folder: {}",
                path.display()
            ),
            Self::RootUnavailable { path, message } => {
                write!(formatter, "Could not access {}: {message}", path.display())
            }
            Self::CanonicalizeRoot { path, message } => write!(
                formatter,
                "Could not resolve the selected folder {}: {message}",
                path.display()
            ),
            Self::WorkerSetup { message } => formatter.write_str(message),
        }
    }
}

impl std::error::Error for ScanError {}

impl From<ScanError> for AppError {
    fn from(error: ScanError) -> Self {
        match error {
            ScanError::WorkerSetup { message } => AppError::internal(message),
            other => AppError::invalid_request(other.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setup_errors_map_to_internal_app_errors() {
        let error: AppError = ScanError::WorkerSetup {
            message: "thread unavailable".into(),
        }
        .into();

        assert_eq!(error, AppError::internal("thread unavailable"));
    }

    #[test]
    fn root_errors_map_to_invalid_request_app_errors() {
        let error: AppError = ScanError::EmptyRoot.into();

        assert!(matches!(error, AppError::InvalidRequest { .. }));
    }
}
