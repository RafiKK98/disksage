pub mod database;
pub mod errors;
pub mod repository;

pub use errors::{StorageError, StorageResult};
pub use repository::HistoryStore;

use std::sync::Arc;
use tauri::{AppHandle, Manager};

#[derive(Clone)]
pub struct HistoryState {
    inner: Result<Arc<HistoryStore>, String>,
}

impl HistoryState {
    pub fn initialize(app: &AppHandle) -> Self {
        let store_result = (|| -> StorageResult<HistoryStore> {
            let app_data_dir = app.path().app_data_dir().map_err(|e| {
                StorageError::Database(format!("Could not resolve app data directory: {e}"))
            })?;
            let db_path = app_data_dir.join("disksage.db");
            let conn = database::open_database(&db_path)?;
            Ok(HistoryStore::new(conn))
        })();

        match store_result {
            Ok(store) => {
                tracing::info!("Persistent scan history initialized.");
                Self {
                    inner: Ok(Arc::new(store)),
                }
            }
            Err(error) => {
                tracing::error!(
                    error = %error,
                    "Persistent scan history is unavailable; history commands will report the error and scans will continue without persistence."
                );
                Self {
                    inner: Err(error.to_string()),
                }
            }
        }
    }

    pub fn store(&self) -> StorageResult<Arc<HistoryStore>> {
        match &self.inner {
            Ok(store) => Ok(Arc::clone(store)),
            Err(msg) => Err(StorageError::Database(msg.clone())),
        }
    }
}
