use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupTarget {
    pub group_hash: String,
    pub size_bytes: u64,
    pub relative_path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CleanupStatus {
    Completed,
    Partial,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CleanupOutcomeStatus {
    Trashed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CleanupFailureReason {
    InvalidPath,
    OutsideRoot,
    Missing,
    Changed,
    PermissionDenied,
    UnsupportedEntry,
    KeeperUnavailable,
    TrashUnavailable,
    TrashFailed,
    IoError,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupOutcome {
    pub group_hash: String,
    pub relative_path: String,
    pub name: String,
    pub size_bytes: u64,
    pub status: CleanupOutcomeStatus,
    pub reason: Option<CleanupFailureReason>,
    pub message: Option<String>,
    pub space_reclaimable_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupReport {
    pub cleanup_id: String,
    pub scan_id: String,
    pub status: CleanupStatus,
    pub started_at_ms: i64,
    pub finished_at_ms: i64,
    pub duration_ms: u64,
    pub total_targets: u64,
    pub trashed_count: u64,
    pub failed_count: u64,
    pub cancelled_count: u64,
    pub selected_bytes: u64,
    pub reclaimable_bytes: u64,
    pub outcomes: Vec<CleanupOutcome>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupProgress {
    pub processed_targets: u64,
    pub total_targets: u64,
    pub trashed_targets: u64,
    pub failed_targets: u64,
    pub cancelled_targets: u64,
    pub current_path: Option<String>,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupProgressEvent {
    pub cleanup_id: String,
    pub scan_id: String,
    #[serde(flatten)]
    pub progress: CleanupProgress,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupFinishedEvent {
    pub cleanup_id: String,
    pub scan_id: String,
    pub status: CleanupStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub persistence_warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupStartResponse {
    pub cleanup_id: String,
    pub scan_id: String,
    pub total_targets: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelCleanupResponse {
    pub cleanup_id: String,
    pub cancellation_requested: bool,
}
