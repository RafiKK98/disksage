mod analysis;
mod app_status;
mod duplicate;
mod scan;

pub use analysis::{
    ExtensionUsage, FileCategory, FileCategoryUsage, LargestDirectory, LargestFile, StorageAnalysis,
};
pub use app_status::AppStatus;
pub use duplicate::{
    CancelDuplicateResponse, DuplicateFile, DuplicateFinishedEvent, DuplicateGroup, DuplicateIssue,
    DuplicateIssueKind, DuplicateProgress, DuplicateProgressEvent, DuplicateReport,
    DuplicateStartResponse, DuplicateStatus,
};
pub use scan::{
    CancelScanResponse, ScanEntry, ScanEntryKind, ScanFinishedEvent, ScanIssue, ScanIssueKind,
    ScanProgress, ScanProgressEvent, ScanReport, ScanResult, ScanStartResponse, ScanStatus,
    ScanSummary,
};
