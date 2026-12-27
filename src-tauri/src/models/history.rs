use super::{
    CleanupReport, DuplicateReport, DuplicateStatus, ScanIssue, ScanReport, ScanStatus,
    ScanSummary, StorageAnalysis,
};
use serde::{Deserialize, Serialize};

pub const HISTORY_CLEANUP_REPORT_LIMIT: usize = 20;
pub const HISTORY_SEARCH_MAX_CHARS: usize = 256;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HistorySort {
    #[default]
    StartedDesc,
    StartedAsc,
    TotalBytesDesc,
    FileCountDesc,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryListQuery {
    pub page: u32,
    pub page_size: u32,
    pub search: Option<String>,
    pub status: Option<ScanStatus>,
    #[serde(default)]
    pub sort: HistorySort,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryScanItem {
    pub scan_id: String,
    pub summary: ScanSummary,
    pub duplicate_status: Option<DuplicateStatus>,
    pub cleanup_count: u64,
    pub persisted_at_ms: i64,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanHistoryPage {
    pub items: Vec<HistoryScanItem>,
    pub total_items: u64,
    pub page: u32,
    pub page_size: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanHistoryDetail {
    pub scan_id: String,
    pub summary: ScanSummary,
    pub analysis: StorageAnalysis,
    pub issues: Vec<ScanIssue>,
    pub total_issue_count: u64,
    pub failure_message: Option<String>,
    pub duplicate_report: Option<DuplicateReport>,
    pub cleanup_reports: Vec<CleanupReport>,
    pub total_cleanup_count: u64,
    pub persisted_at_ms: i64,
    pub updated_at_ms: i64,
}

impl ScanHistoryDetail {
    pub fn into_report(self) -> ScanReport {
        ScanReport {
            scan_id: self.scan_id,
            summary: self.summary,
            analysis: self.analysis,
            issues: self.issues,
            total_issue_count: self.total_issue_count,
            failure_message: self.failure_message,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearHistoryResponse {
    pub cleared_scan_count: u64,
}
