use crate::models::{ScanReport, ScanResult, StorageAnalysis};
use crate::scanner::cancellation::CancellationToken;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

const MAX_COMPLETED_SESSIONS: usize = 4;

#[derive(Clone)]
pub struct ScanRegistry {
    inner: Arc<RegistryInner>,
}

struct RegistryInner {
    next_id: AtomicU64,
    state: Mutex<RegistryState>,
}

struct CompletedScan {
    result: Arc<ScanResult>,
    analysis: Arc<StorageAnalysis>,
}

#[derive(Default)]
struct RegistryState {
    active: HashMap<String, Arc<CancellationToken>>,
    completed: HashMap<String, Arc<CompletedScan>>,
    completed_order: VecDeque<String>,
}

impl Default for ScanRegistry {
    fn default() -> Self {
        Self::new()
    }
}

impl ScanRegistry {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(RegistryInner {
                next_id: AtomicU64::new(1),
                state: Mutex::new(RegistryState::default()),
            }),
        }
    }

    pub fn create_session(&self) -> (String, Arc<CancellationToken>) {
        let scan_id = format!("scan-{}", self.inner.next_id.fetch_add(1, Ordering::SeqCst));
        let cancellation = Arc::new(CancellationToken::new());

        lock_state(&self.inner.state)
            .active
            .insert(scan_id.clone(), Arc::clone(&cancellation));

        (scan_id, cancellation)
    }

    pub fn cancel(&self, scan_id: &str) -> bool {
        let state = lock_state(&self.inner.state);

        match state.active.get(scan_id) {
            Some(cancellation) => {
                cancellation.cancel();
                true
            }
            None => false,
        }
    }

    pub fn abort_session(&self, scan_id: &str) {
        lock_state(&self.inner.state).active.remove(scan_id);
    }

    pub fn complete_session(&self, scan_id: &str, result: ScanResult, analysis: StorageAnalysis) {
        let mut state = lock_state(&self.inner.state);
        state.active.remove(scan_id);

        let inserted = state
            .completed
            .insert(
                scan_id.to_string(),
                Arc::new(CompletedScan {
                    result: Arc::new(result),
                    analysis: Arc::new(analysis),
                }),
            )
            .is_none();
        if inserted {
            state.completed_order.push_back(scan_id.to_string());
        }

        while state.completed_order.len() > MAX_COMPLETED_SESSIONS {
            if let Some(oldest) = state.completed_order.pop_front() {
                state.completed.remove(&oldest);
            }
        }
    }

    pub fn get_report(&self, scan_id: &str, issue_limit: usize) -> Option<ScanReport> {
        let completed = {
            let state = lock_state(&self.inner.state);
            state.completed.get(scan_id).cloned()?
        };

        Some(
            completed
                .result
                .report(issue_limit, (*completed.analysis).clone()),
        )
    }
}

fn lock_state(state: &Mutex<RegistryState>) -> MutexGuard<'_, RegistryState> {
    state.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analyzer::analyze_entries;
    use crate::models::{ScanEntry, ScanEntryKind, ScanStatus, ScanSummary};
    use crate::scanner::orchestrator::failed_result;

    fn sample_result(scan_id: &str) -> ScanResult {
        failed_result(
            scan_id.to_string(),
            "fixture".into(),
            "synthetic failure".into(),
            100,
            10,
        )
    }

    fn complete_failed(registry: &ScanRegistry, scan_id: &str) {
        let result = sample_result(scan_id);
        let analysis = analyze_entries(&result.entries);
        registry.complete_session(scan_id, result, analysis);
    }

    fn sample_partial_result(scan_id: &str) -> ScanResult {
        ScanResult {
            scan_id: scan_id.into(),
            summary: ScanSummary {
                root: "fixture".into(),
                status: ScanStatus::Partial,
                file_count: 1,
                directory_count: 2,
                total_bytes: 128,
                issue_count: 1,
                error_count: 1,
                warning_count: 0,
                started_at_ms: 100,
                finished_at_ms: 120,
                duration_ms: 20,
            },
            entries: vec![
                ScanEntry {
                    relative_path: ".".into(),
                    absolute_path: "fixture".into(),
                    name: "fixture".into(),
                    kind: ScanEntryKind::Directory,
                    extension: None,
                    size_bytes: 0,
                    modified_at_ms: Some(100),
                    created_at_ms: None,
                },
                ScanEntry {
                    relative_path: "nested".into(),
                    absolute_path: "fixture/nested".into(),
                    name: "nested".into(),
                    kind: ScanEntryKind::Directory,
                    extension: None,
                    size_bytes: 0,
                    modified_at_ms: Some(100),
                    created_at_ms: None,
                },
                ScanEntry {
                    relative_path: "nested/captured.bin".into(),
                    absolute_path: "fixture/nested/captured.bin".into(),
                    name: "captured.bin".into(),
                    kind: ScanEntryKind::File,
                    extension: Some("bin".into()),
                    size_bytes: 128,
                    modified_at_ms: Some(100),
                    created_at_ms: None,
                },
            ],
            issues: Vec::new(),
            failure_message: None,
        }
    }

    #[test]
    fn sessions_have_independent_cancellation_tokens() {
        let registry = ScanRegistry::new();
        let (first_id, first_token) = registry.create_session();
        let (second_id, second_token) = registry.create_session();

        assert_ne!(first_id, second_id);
        assert!(registry.cancel(&first_id));
        assert!(first_token.is_cancelled());
        assert!(!second_token.is_cancelled());
        assert!(!registry.cancel("unknown-scan"));
    }

    #[test]
    fn completing_one_session_does_not_affect_another() {
        let registry = ScanRegistry::new();
        let (first_id, first_token) = registry.create_session();
        let (second_id, _second_token) = registry.create_session();

        complete_failed(&registry, &first_id);

        let report = registry
            .get_report(&first_id, 10)
            .expect("completed session should be available");
        assert_eq!(report.scan_id, first_id);
        assert_eq!(report.summary.status, crate::models::ScanStatus::Failed);
        assert!(!registry.cancel(&first_id));
        assert!(!first_token.is_cancelled());

        assert!(registry.get_report(&second_id, 10).is_none());
        assert!(registry.cancel(&second_id));
    }

    #[test]
    fn aborted_session_is_no_longer_cancellable() {
        let registry = ScanRegistry::new();
        let (scan_id, token) = registry.create_session();

        registry.abort_session(&scan_id);

        assert!(!registry.cancel(&scan_id));
        assert!(!token.is_cancelled());
    }

    #[test]
    fn completed_results_are_bounded_and_evicted_oldest_first() {
        let registry = ScanRegistry::new();
        let mut ids = Vec::new();

        for _ in 0..=MAX_COMPLETED_SESSIONS {
            let (scan_id, _token) = registry.create_session();
            complete_failed(&registry, &scan_id);
            ids.push(scan_id);
        }

        assert!(registry.get_report(&ids[0], 10).is_none());
        for scan_id in &ids[1..] {
            let report = registry
                .get_report(scan_id, 10)
                .expect("recent completed session should be available");
            assert_eq!(&report.scan_id, scan_id);
        }
    }

    #[test]
    fn report_uses_requested_issue_preview_limit() {
        let registry = ScanRegistry::new();
        let (scan_id, _token) = registry.create_session();
        complete_failed(&registry, &scan_id);

        let report = registry
            .get_report(&scan_id, 0)
            .expect("completed session should be available");

        assert!(report.issues.is_empty());
        assert_eq!(report.failure_message.as_deref(), Some("synthetic failure"));
    }

    #[test]
    fn partial_reports_preserve_captured_analysis_once_computed() {
        let registry = ScanRegistry::new();
        let (scan_id, _token) = registry.create_session();
        let result = sample_partial_result(&scan_id);
        let expected_analysis = analyze_entries(&result.entries);
        registry.complete_session(&scan_id, result, expected_analysis.clone());

        let report = registry
            .get_report(&scan_id, 10)
            .expect("partial session should be available");

        assert_eq!(report.summary.status, ScanStatus::Partial);
        assert_eq!(report.analysis, expected_analysis);
        assert_eq!(report.analysis.total_bytes, 128);
        assert_eq!(report.analysis.file_count, 1);
        assert_eq!(report.analysis.directory_count, 2);
        assert_eq!(
            report.analysis.largest_files[0].relative_path,
            "nested/captured.bin"
        );
        assert_eq!(
            report.analysis.largest_directories[0].relative_path,
            "nested"
        );
    }
}
