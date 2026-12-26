use super::ScanStatus;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub(crate) struct FileIdentity {
    pub volume: u64,
    pub index: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DuplicateStatus {
    Completed,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DuplicateIssueKind {
    PermissionDenied,
    NotFound,
    Changed,
    BoundaryViolation,
    SymlinkSkipped,
    IoError,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateIssue {
    pub kind: DuplicateIssueKind,
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateFile {
    pub relative_path: String,
    pub name: String,
    pub size_bytes: u64,
    pub modified_at_ms: Option<i64>,
    pub hard_link: bool,
    pub physical_group: u32,
    #[serde(skip)]
    pub(crate) physical_id: Option<FileIdentity>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub hash: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub physical_file_count: u64,
    pub files: Vec<DuplicateFile>,
    pub reclaimable_bytes: u64,
    pub files_truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateReport {
    pub scan_id: String,
    pub scan_status: ScanStatus,
    pub status: DuplicateStatus,
    pub groups: Vec<DuplicateGroup>,
    pub total_group_count: u64,
    pub total_reclaimable_bytes: u64,
    pub groups_truncated: bool,
    pub candidate_file_count: u64,
    pub hashed_file_count: u64,
    pub hashed_bytes: u64,
    pub issues: Vec<DuplicateIssue>,
    pub total_issue_count: u64,
    pub failure_message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateProgress {
    pub candidates_processed: u64,
    pub candidate_file_count: u64,
    pub files_hashed: u64,
    pub bytes_hashed: u64,
    pub current_path: Option<String>,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateProgressEvent {
    pub scan_id: String,
    #[serde(flatten)]
    pub progress: DuplicateProgress,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateFinishedEvent {
    pub scan_id: String,
    pub status: DuplicateStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateStartResponse {
    pub scan_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelDuplicateResponse {
    pub scan_id: String,
    pub cancellation_requested: bool,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn duplicate_report_serializes_camel_case_fields_and_snake_case_enums() {
        let report = DuplicateReport {
            scan_id: "scan-1".into(),
            scan_status: ScanStatus::Partial,
            status: DuplicateStatus::Completed,
            groups: vec![DuplicateGroup {
                hash: "abc123".into(),
                size_bytes: 4096,
                file_count: 3,
                physical_file_count: 2,
                files: vec![DuplicateFile {
                    relative_path: "docs/report.pdf".into(),
                    name: "report.pdf".into(),
                    size_bytes: 4096,
                    modified_at_ms: Some(1_700_000_000_000),
                    hard_link: true,
                    physical_group: 1,
                    physical_id: None,
                }],
                reclaimable_bytes: 4096,
                files_truncated: false,
            }],
            total_group_count: 1,
            total_reclaimable_bytes: 4096,
            groups_truncated: false,
            candidate_file_count: 3,
            hashed_file_count: 2,
            hashed_bytes: 8192,
            issues: vec![DuplicateIssue {
                kind: DuplicateIssueKind::Changed,
                path: "notes.txt".into(),
                message: "Changed during hashing.".into(),
            }],
            total_issue_count: 1,
            failure_message: None,
        };

        let serialized = serde_json::to_value(report).expect("duplicate report should serialize");

        assert_eq!(
            serialized,
            json!({
                "scanId": "scan-1",
                "scanStatus": "partial",
                "status": "completed",
                "groups": [{
                    "hash": "abc123",
                    "sizeBytes": 4096,
                    "fileCount": 3,
                    "physicalFileCount": 2,
                    "files": [{
                        "relativePath": "docs/report.pdf",
                        "name": "report.pdf",
                        "sizeBytes": 4096,
                        "modifiedAtMs": 1_700_000_000_000_i64,
                        "hardLink": true,
                        "physicalGroup": 1
                    }],
                    "reclaimableBytes": 4096,
                    "filesTruncated": false
                }],
                "totalGroupCount": 1,
                "totalReclaimableBytes": 4096,
                "groupsTruncated": false,
                "candidateFileCount": 3,
                "hashedFileCount": 2,
                "hashedBytes": 8192,
                "issues": [{
                    "kind": "changed",
                    "path": "notes.txt",
                    "message": "Changed during hashing."
                }],
                "totalIssueCount": 1,
                "failureMessage": null
            })
        );
    }

    #[test]
    fn duplicate_progress_event_flattens_progress_fields() {
        let event = DuplicateProgressEvent {
            scan_id: "scan-1".into(),
            progress: DuplicateProgress {
                candidates_processed: 2,
                candidate_file_count: 5,
                files_hashed: 1,
                bytes_hashed: 128,
                current_path: Some("media/clip.bin".into()),
                elapsed_ms: 25,
            },
        };

        let serialized = serde_json::to_value(event).expect("progress event should serialize");

        assert_eq!(
            serialized,
            json!({
                "scanId": "scan-1",
                "candidatesProcessed": 2,
                "candidateFileCount": 5,
                "filesHashed": 1,
                "bytesHashed": 128,
                "currentPath": "media/clip.bin",
                "elapsedMs": 25
            })
        );
    }
}
