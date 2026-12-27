use super::StorageAnalysis;
use serde::{Deserialize, Serialize};

pub const SCAN_REPORT_ISSUE_LIMIT: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScanStatus {
    Completed,
    Partial,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScanEntryKind {
    File,
    Directory,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanEntry {
    pub relative_path: String,
    pub absolute_path: String,
    pub name: String,
    pub kind: ScanEntryKind,
    pub extension: Option<String>,
    pub size_bytes: u64,
    pub modified_at_ms: Option<i64>,
    pub created_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScanIssueKind {
    PermissionDenied,
    NotFound,
    IoError,
    BoundaryViolation,
    SymlinkSkipped,
    UnsupportedEntry,
}

impl ScanIssueKind {
    pub fn is_error(self) -> bool {
        !matches!(self, Self::SymlinkSkipped | Self::UnsupportedEntry)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanIssue {
    pub kind: ScanIssueKind,
    pub path: String,
    pub message: String,
}

impl ScanIssue {
    pub fn is_error(&self) -> bool {
        self.kind.is_error()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    pub root: String,
    pub status: ScanStatus,
    pub file_count: u64,
    pub directory_count: u64,
    pub total_bytes: u64,
    pub issue_count: u64,
    pub error_count: u64,
    pub warning_count: u64,
    pub started_at_ms: i64,
    pub finished_at_ms: i64,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub files_scanned: u64,
    pub directories_scanned: u64,
    pub bytes_scanned: u64,
    pub issues_count: u64,
    pub current_path: Option<String>,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgressEvent {
    pub scan_id: String,
    #[serde(flatten)]
    pub progress: ScanProgress,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanFinishedEvent {
    pub scan_id: String,
    pub status: ScanStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub persistence_warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanStartResponse {
    pub scan_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelScanResponse {
    pub scan_id: String,
    pub cancellation_requested: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub scan_id: String,
    pub summary: ScanSummary,
    pub analysis: StorageAnalysis,
    pub issues: Vec<ScanIssue>,
    pub total_issue_count: u64,
    pub failure_message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub scan_id: String,
    pub summary: ScanSummary,
    pub entries: Vec<ScanEntry>,
    pub issues: Vec<ScanIssue>,
    pub failure_message: Option<String>,
}

impl ScanResult {
    pub fn report(&self, issue_limit: usize, analysis: StorageAnalysis) -> ScanReport {
        ScanReport {
            scan_id: self.scan_id.clone(),
            summary: self.summary.clone(),
            analysis,
            issues: self.issues.iter().take(issue_limit).cloned().collect(),
            total_issue_count: self.summary.issue_count,
            failure_message: self.failure_message.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_entry() -> ScanEntry {
        ScanEntry {
            relative_path: "nested/report.txt".into(),
            absolute_path: "C:\\fixture\\nested\\report.txt".into(),
            name: "report.txt".into(),
            kind: ScanEntryKind::File,
            extension: Some("txt".into()),
            size_bytes: 42,
            modified_at_ms: Some(1_700_000_000_000),
            created_at_ms: None,
        }
    }

    fn sample_summary(status: ScanStatus) -> ScanSummary {
        ScanSummary {
            root: "C:\\fixture".into(),
            status,
            file_count: 1,
            directory_count: 2,
            total_bytes: 42,
            issue_count: 3,
            error_count: 1,
            warning_count: 2,
            started_at_ms: 100,
            finished_at_ms: 150,
            duration_ms: 50,
        }
    }

    #[test]
    fn scan_status_serializes_as_snake_case() {
        let serialized = serde_json::to_value(ScanSummary {
            status: ScanStatus::Partial,
            ..sample_summary(ScanStatus::Completed)
        })
        .expect("summary should serialize");

        assert_eq!(serialized["status"], json!("partial"));
    }

    #[test]
    fn scan_entry_serializes_camel_case_metadata() {
        let serialized = serde_json::to_value(sample_entry()).expect("entry should serialize");

        assert_eq!(
            serialized,
            json!({
                "relativePath": "nested/report.txt",
                "absolutePath": "C:\\fixture\\nested\\report.txt",
                "name": "report.txt",
                "kind": "file",
                "extension": "txt",
                "sizeBytes": 42,
                "modifiedAtMs": 1_700_000_000_000_i64,
                "createdAtMs": null,
            })
        );
    }

    #[test]
    fn progress_event_flattens_progress_fields() {
        let event = ScanProgressEvent {
            scan_id: "scan-1".into(),
            progress: ScanProgress {
                files_scanned: 4,
                directories_scanned: 2,
                bytes_scanned: 128,
                issues_count: 1,
                current_path: Some("nested".into()),
                elapsed_ms: 25,
            },
        };

        let serialized = serde_json::to_value(event).expect("progress event should serialize");

        assert_eq!(
            serialized,
            json!({
                "scanId": "scan-1",
                "filesScanned": 4,
                "directoriesScanned": 2,
                "bytesScanned": 128,
                "issuesCount": 1,
                "currentPath": "nested",
                "elapsedMs": 25,
            })
        );
    }

    #[test]
    fn report_caps_issue_preview_without_losing_total() {
        let issues = (0..5)
            .map(|index| ScanIssue {
                kind: ScanIssueKind::PermissionDenied,
                path: format!("private/{index}"),
                message: "Permission denied.".into(),
            })
            .collect::<Vec<_>>();
        let result = ScanResult {
            scan_id: "scan-1".into(),
            summary: ScanSummary {
                issue_count: 5,
                error_count: 5,
                warning_count: 0,
                ..sample_summary(ScanStatus::Partial)
            },
            entries: vec![sample_entry()],
            issues,
            failure_message: None,
        };

        let analysis = StorageAnalysis {
            total_bytes: 42,
            file_count: 1,
            directory_count: 2,
            ..StorageAnalysis::default()
        };
        let report = result.report(2, analysis.clone());

        assert_eq!(report.scan_id, "scan-1");
        assert_eq!(report.total_issue_count, 5);
        assert_eq!(report.analysis, analysis);
        assert_eq!(report.issues.len(), 2);
        assert_eq!(report.issues[0].path, "private/0");
        assert_eq!(report.issues[1].path, "private/1");

        let serialized = serde_json::to_value(report).expect("report should serialize");
        assert_eq!(serialized["analysis"]["fileCount"], json!(1));
        assert_eq!(serialized["analysis"]["totalBytes"], json!(42));
    }
}
