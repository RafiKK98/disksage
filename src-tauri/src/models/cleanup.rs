use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupTarget {
    pub group_hash: String,
    pub size_bytes: u64,
    pub relative_path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CleanupStatus {
    Completed,
    Partial,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CleanupOutcomeStatus {
    Trashed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupProgressEvent {
    pub cleanup_id: String,
    pub scan_id: String,
    #[serde(flatten)]
    pub progress: CleanupProgress,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupFinishedEvent {
    pub cleanup_id: String,
    pub scan_id: String,
    pub status: CleanupStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupStartResponse {
    pub cleanup_id: String,
    pub scan_id: String,
    pub total_targets: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelCleanupResponse {
    pub cleanup_id: String,
    pub cancellation_requested: bool,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn cleanup_report_serializes_camel_case_fields_and_snake_case_enums() {
        let report = CleanupReport {
            cleanup_id: "cleanup-1".into(),
            scan_id: "scan-1".into(),
            status: CleanupStatus::Partial,
            started_at_ms: 100,
            finished_at_ms: 150,
            duration_ms: 50,
            total_targets: 2,
            trashed_count: 1,
            failed_count: 1,
            cancelled_count: 0,
            selected_bytes: 8192,
            reclaimable_bytes: 4096,
            outcomes: vec![
                CleanupOutcome {
                    group_hash: "abc123".into(),
                    relative_path: "docs/copy.pdf".into(),
                    name: "copy.pdf".into(),
                    size_bytes: 4096,
                    status: CleanupOutcomeStatus::Trashed,
                    reason: None,
                    message: None,
                    space_reclaimable_bytes: 4096,
                },
                CleanupOutcome {
                    group_hash: "abc123".into(),
                    relative_path: "docs/missing.pdf".into(),
                    name: "missing.pdf".into(),
                    size_bytes: 4096,
                    status: CleanupOutcomeStatus::Failed,
                    reason: Some(CleanupFailureReason::Missing),
                    message: Some("The file is no longer available.".into()),
                    space_reclaimable_bytes: 0,
                },
            ],
        };

        let serialized = serde_json::to_value(report).expect("cleanup report should serialize");

        assert_eq!(
            serialized,
            json!({
                "cleanupId": "cleanup-1",
                "scanId": "scan-1",
                "status": "partial",
                "startedAtMs": 100,
                "finishedAtMs": 150,
                "durationMs": 50,
                "totalTargets": 2,
                "trashedCount": 1,
                "failedCount": 1,
                "cancelledCount": 0,
                "selectedBytes": 8192,
                "reclaimableBytes": 4096,
                "outcomes": [
                    {
                        "groupHash": "abc123",
                        "relativePath": "docs/copy.pdf",
                        "name": "copy.pdf",
                        "sizeBytes": 4096,
                        "status": "trashed",
                        "reason": null,
                        "message": null,
                        "spaceReclaimableBytes": 4096
                    },
                    {
                        "groupHash": "abc123",
                        "relativePath": "docs/missing.pdf",
                        "name": "missing.pdf",
                        "sizeBytes": 4096,
                        "status": "failed",
                        "reason": "missing",
                        "message": "The file is no longer available.",
                        "spaceReclaimableBytes": 0
                    }
                ]
            })
        );
    }

    #[test]
    fn cleanup_progress_event_flattens_progress_fields() {
        let event = CleanupProgressEvent {
            cleanup_id: "cleanup-1".into(),
            scan_id: "scan-1".into(),
            progress: CleanupProgress {
                processed_targets: 1,
                total_targets: 3,
                trashed_targets: 1,
                failed_targets: 0,
                cancelled_targets: 0,
                current_path: Some("docs/copy.pdf".into()),
                elapsed_ms: 25,
            },
        };

        let serialized = serde_json::to_value(event).expect("cleanup event should serialize");

        assert_eq!(
            serialized,
            json!({
                "cleanupId": "cleanup-1",
                "scanId": "scan-1",
                "processedTargets": 1,
                "totalTargets": 3,
                "trashedTargets": 1,
                "failedTargets": 0,
                "cancelledTargets": 0,
                "currentPath": "docs/copy.pdf",
                "elapsedMs": 25
            })
        );
    }

    #[test]
    fn cleanup_targets_deserialize_camel_case_payloads() {
        let targets: Vec<CleanupTarget> = serde_json::from_value(json!([
            {
                "groupHash": "abc123",
                "sizeBytes": 4096,
                "relativePath": "docs/copy.pdf"
            }
        ]))
        .expect("cleanup targets should deserialize");

        assert_eq!(
            targets,
            vec![CleanupTarget {
                group_hash: "abc123".into(),
                size_bytes: 4096,
                relative_path: "docs/copy.pdf".into(),
            }]
        );
    }
}
