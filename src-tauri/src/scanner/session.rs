use crate::models::{
    CleanupReport, CleanupTarget, DuplicateReport, ScanReport, ScanResult, ScanStatus,
    StorageAnalysis,
};
use crate::operations::{CleanupPlan, build_cleanup_cache_update, build_cleanup_plan};
use crate::scanner::cancellation::CancellationToken;
use crate::storage::{HistoryStore, StorageResult};
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

const MAX_COMPLETED_SESSIONS: usize = 4;
const MAX_CLEANUP_RESULTS: usize = 8;

#[derive(Clone)]
pub struct ScanRegistry {
    inner: Arc<RegistryInner>,
}

struct RegistryInner {
    next_id: AtomicU64,
    next_generation: AtomicU64,
    state: Mutex<RegistryState>,
    store: Option<Arc<HistoryStore>>,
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
    duplicate_active: HashMap<String, Arc<CancellationToken>>,
    duplicate_reports: HashMap<String, Arc<DuplicateReport>>,
    cleanup_active: HashMap<String, ActiveCleanup>,
    cleanup_target_locks: HashMap<String, String>,
    cleanup_results: HashMap<String, Arc<CleanupReport>>,
    cleanup_results_order: VecDeque<String>,
}

struct ActiveCleanup {
    cleanup_id: String,
    cancellation: Arc<CancellationToken>,
    target_keys: Vec<String>,
    scan_result: Arc<ScanResult>,
    duplicate_report: Arc<DuplicateReport>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DuplicateStartError {
    Unavailable,
    CleanupInProgress,
}

#[derive(Debug)]
pub struct CleanupRegistration {
    pub plan: CleanupPlan,
    pub cancellation: Arc<CancellationToken>,
    pub scan_result: Arc<ScanResult>,
    pub duplicate_report: Arc<DuplicateReport>,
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
                next_generation: AtomicU64::new(1),
                state: Mutex::new(RegistryState::default()),
                store: None,
            }),
        }
    }

    pub fn with_store(store: Arc<HistoryStore>) -> Self {
        Self {
            inner: Arc::new(RegistryInner {
                next_id: AtomicU64::new(1),
                next_generation: AtomicU64::new(1),
                state: Mutex::new(RegistryState::default()),
                store: Some(store),
            }),
        }
    }

    pub fn store(&self) -> Option<&Arc<HistoryStore>> {
        self.inner.store.as_ref()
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

    pub fn complete_session(
        &self,
        scan_id: &str,
        result: ScanResult,
        analysis: StorageAnalysis,
    ) -> u64 {
        self.finish_session(scan_id, result, analysis).0
    }

    pub fn finish_session(
        &self,
        scan_id: &str,
        result: ScanResult,
        analysis: StorageAnalysis,
    ) -> (u64, Option<String>) {
        let (generation, scan_result_arc, analysis_arc) = {
            let mut state = lock_state(&self.inner.state);
            let generation = self.inner.next_generation.fetch_add(1, Ordering::SeqCst);
            state.active.remove(scan_id);

            let scan_result_arc = Arc::new(result);
            let analysis_arc = Arc::new(analysis);

            let inserted = state
                .completed
                .insert(
                    scan_id.to_string(),
                    Arc::new(CompletedScan {
                        result: Arc::clone(&scan_result_arc),
                        analysis: Arc::clone(&analysis_arc),
                    }),
                )
                .is_none();
            if inserted {
                state.completed_order.push_back(scan_id.to_string());
            }

            while state.completed_order.len() > MAX_COMPLETED_SESSIONS {
                if let Some(oldest) = state.completed_order.pop_front() {
                    drop(state.completed.remove(&oldest));
                    if let Some(cancellation) = state.duplicate_active.remove(&oldest) {
                        cancellation.cancel();
                    }
                    if let Some(cleanup) = state.cleanup_active.get(&oldest) {
                        cleanup.cancellation.cancel();
                    }
                    drop(state.duplicate_reports.remove(&oldest));
                }
            }

            (generation, scan_result_arc, analysis_arc)
        };

        let warning = self.inner.store.as_ref().and_then(|store| {
            persistence_warning(
                scan_id,
                "persist_scan",
                "The scan result",
                store.persist_scan(&scan_result_arc, &analysis_arc, generation),
            )
        });
        (generation, warning)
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

    pub fn begin_duplicate_detection(
        &self,
        scan_id: &str,
    ) -> Result<(Arc<ScanResult>, Arc<CancellationToken>), DuplicateStartError> {
        let mut state = lock_state(&self.inner.state);
        let completed = state
            .completed
            .get(scan_id)
            .cloned()
            .ok_or(DuplicateStartError::Unavailable)?;
        if completed.result.summary.status == ScanStatus::Failed {
            return Err(DuplicateStartError::Unavailable);
        }
        if state.cleanup_active.contains_key(scan_id) {
            return Err(DuplicateStartError::CleanupInProgress);
        }

        let cancellation = Arc::new(CancellationToken::new());
        if let Some(previous) = state
            .duplicate_active
            .insert(scan_id.to_string(), Arc::clone(&cancellation))
        {
            previous.cancel();
        }
        drop(state.duplicate_reports.remove(scan_id));
        Ok((Arc::clone(&completed.result), cancellation))
    }

    pub fn cancel_duplicate_detection(&self, scan_id: &str) -> bool {
        let state = lock_state(&self.inner.state);
        match state.duplicate_active.get(scan_id) {
            Some(cancellation) => {
                cancellation.cancel();
                true
            }
            None => false,
        }
    }

    pub fn abort_duplicate_detection(&self, scan_id: &str, cancellation: &Arc<CancellationToken>) {
        let mut state = lock_state(&self.inner.state);
        let is_current = state
            .duplicate_active
            .get(scan_id)
            .is_some_and(|current| Arc::ptr_eq(current, cancellation));
        if is_current {
            state.duplicate_active.remove(scan_id);
        }
    }

    pub fn complete_duplicate_detection(
        &self,
        scan_id: &str,
        cancellation: &Arc<CancellationToken>,
        report: DuplicateReport,
    ) -> bool {
        self.finish_duplicate_detection(scan_id, cancellation, report)
            .0
    }

    pub fn finish_duplicate_detection(
        &self,
        scan_id: &str,
        cancellation: &Arc<CancellationToken>,
        report: DuplicateReport,
    ) -> (bool, Option<String>) {
        let persisted = {
            let mut state = lock_state(&self.inner.state);
            let is_current = state
                .duplicate_active
                .get(scan_id)
                .is_some_and(|current| Arc::ptr_eq(current, cancellation));
            if !is_current {
                return (false, None);
            }

            let generation = self.inner.next_generation.fetch_add(1, Ordering::SeqCst);
            state.duplicate_active.remove(scan_id);
            let report_arc = Arc::new(report);
            state
                .duplicate_reports
                .insert(scan_id.to_string(), Arc::clone(&report_arc));
            (generation, report_arc)
        };

        let (generation, report_arc) = persisted;
        let warning = self.inner.store.as_ref().and_then(|store| {
            persistence_warning(
                scan_id,
                "persist_duplicate_report",
                "The duplicate results",
                store.persist_duplicate_report(scan_id, &report_arc, generation),
            )
        });
        (true, warning)
    }

    pub fn get_duplicate_report(&self, scan_id: &str) -> Option<DuplicateReport> {
        let report = {
            let state = lock_state(&self.inner.state);
            state.duplicate_reports.get(scan_id).cloned()?
        };

        Some((*report).clone())
    }

    pub fn cleanup_in_progress(&self, scan_id: &str) -> bool {
        lock_state(&self.inner.state)
            .cleanup_active
            .contains_key(scan_id)
    }

    pub fn begin_cleanup(
        &self,
        scan_id: &str,
        targets: &[CleanupTarget],
    ) -> Result<CleanupRegistration, String> {
        let mut state = lock_state(&self.inner.state);
        if state.cleanup_active.contains_key(scan_id) {
            return Err("A cleanup is already running for this scan.".into());
        }
        if state.duplicate_active.contains_key(scan_id) {
            return Err(
                "Duplicate detection is currently running for this scan. Wait for it to finish before cleaning up files."
                    .into(),
            );
        }
        let completed = state
            .completed
            .get(scan_id)
            .cloned()
            .ok_or_else(|| "Cleanup requires an available, successful scan.".to_string())?;
        let duplicate_report = state
            .duplicate_reports
            .get(scan_id)
            .cloned()
            .ok_or_else(|| "Run duplicate detection before cleaning up files.".to_string())?;
        let cleanup_id = format!(
            "cleanup-{}",
            self.inner.next_id.fetch_add(1, Ordering::SeqCst)
        );
        let plan = build_cleanup_plan(
            cleanup_id.clone(),
            scan_id,
            &completed.result,
            &duplicate_report,
            targets,
        )?;
        let target_keys = plan.target_lock_keys();
        for key in &target_keys {
            if state.cleanup_target_locks.contains_key(key) {
                return Err(
                    "One or more selected files are already being cleaned up by another task."
                        .into(),
                );
            }
        }

        let cancellation = Arc::new(CancellationToken::new());
        state.cleanup_active.insert(
            scan_id.to_string(),
            ActiveCleanup {
                cleanup_id: cleanup_id.clone(),
                cancellation: Arc::clone(&cancellation),
                target_keys: target_keys.clone(),
                scan_result: Arc::clone(&completed.result),
                duplicate_report: Arc::clone(&duplicate_report),
            },
        );
        for key in target_keys {
            state.cleanup_target_locks.insert(key, cleanup_id.clone());
        }

        Ok(CleanupRegistration {
            plan,
            cancellation,
            scan_result: Arc::clone(&completed.result),
            duplicate_report: Arc::clone(&duplicate_report),
        })
    }

    pub fn cancel_cleanup(&self, cleanup_id: &str) -> bool {
        let state = lock_state(&self.inner.state);
        let Some(active) = state
            .cleanup_active
            .values()
            .find(|active| active.cleanup_id == cleanup_id)
        else {
            return false;
        };
        active.cancellation.cancel();
        true
    }

    pub fn abort_cleanup(&self, cleanup_id: &str) {
        let mut state = lock_state(&self.inner.state);
        let Some(scan_id) = state
            .cleanup_active
            .iter()
            .find(|(_, active)| active.cleanup_id == cleanup_id)
            .map(|(scan_id, _)| scan_id.clone())
        else {
            return;
        };
        if let Some(active) = state.cleanup_active.remove(&scan_id) {
            for key in active.target_keys {
                if state
                    .cleanup_target_locks
                    .get(&key)
                    .is_some_and(|locked_by| locked_by == cleanup_id)
                {
                    state.cleanup_target_locks.remove(&key);
                }
            }
        }
    }

    pub fn complete_cleanup(&self, cleanup_id: &str, report: CleanupReport) -> bool {
        self.finish_cleanup(cleanup_id, report).0
    }

    pub fn finish_cleanup(
        &self,
        cleanup_id: &str,
        report: CleanupReport,
    ) -> (bool, Option<String>) {
        let prepared = {
            let mut state = lock_state(&self.inner.state);
            let Some(scan_id) = state
                .cleanup_active
                .iter()
                .find(|(_, active)| active.cleanup_id == cleanup_id)
                .map(|(scan_id, _)| scan_id.clone())
            else {
                return (false, None);
            };
            let Some(active) = state.cleanup_active.remove(&scan_id) else {
                return (false, None);
            };
            let generation = self.inner.next_generation.fetch_add(1, Ordering::SeqCst);
            for key in active.target_keys {
                if state
                    .cleanup_target_locks
                    .get(&key)
                    .is_some_and(|locked_by| locked_by == cleanup_id)
                {
                    state.cleanup_target_locks.remove(&key);
                }
            }

            let update =
                build_cleanup_cache_update(&active.scan_result, &active.duplicate_report, &report);
            if state.completed.contains_key(&scan_id) {
                state.completed.insert(
                    scan_id.clone(),
                    Arc::new(CompletedScan {
                        result: Arc::new(update.scan_result.clone()),
                        analysis: Arc::new(update.analysis.clone()),
                    }),
                );
                state
                    .duplicate_reports
                    .insert(scan_id.clone(), Arc::new(update.duplicate_report.clone()));
            }

            let report_arc = Arc::new(report);
            let inserted = state
                .cleanup_results
                .insert(cleanup_id.to_string(), Arc::clone(&report_arc))
                .is_none();
            if inserted {
                state
                    .cleanup_results_order
                    .push_back(cleanup_id.to_string());
            }
            while state.cleanup_results_order.len() > MAX_CLEANUP_RESULTS {
                if let Some(oldest) = state.cleanup_results_order.pop_front() {
                    state.cleanup_results.remove(&oldest);
                }
            }

            (scan_id, generation, update, report_arc)
        };

        let (scan_id, generation, update, report_arc) = prepared;
        let warning = self.inner.store.as_ref().and_then(|store| {
            persistence_warning(
                &scan_id,
                "persist_cleanup_report",
                "The updated scan state after cleanup",
                store.persist_cleanup_report(
                    &scan_id,
                    &report_arc,
                    Some((&update.scan_result, &update.analysis)),
                    Some(&update.duplicate_report),
                    generation,
                ),
            )
        });
        (true, warning)
    }

    pub fn get_cleanup_result(&self, cleanup_id: &str) -> Option<CleanupReport> {
        let report = {
            let state = lock_state(&self.inner.state);
            state.cleanup_results.get(cleanup_id).cloned()?
        };

        Some((*report).clone())
    }
}

fn persistence_warning(
    scan_id: &str,
    operation: &'static str,
    subject: &str,
    outcome: StorageResult<bool>,
) -> Option<String> {
    match outcome {
        Ok(true) => None,
        Ok(false) => {
            tracing::debug!(
                scan_id,
                operation,
                "History persistence skipped a stale state."
            );
            None
        }
        Err(error) => {
            tracing::error!(
                scan_id,
                operation,
                error = %error,
                "History persistence failed."
            );
            Some(format!(
                "{subject} could not be saved to scan history: {error}. The current result is still available in this session."
            ))
        }
    }
}

fn lock_state(state: &Mutex<RegistryState>) -> MutexGuard<'_, RegistryState> {
    state.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analyzer::analyze_entries;
    use crate::duplicate::failed_duplicate_report;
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

    fn complete_partial(registry: &ScanRegistry, scan_id: &str) {
        let result = sample_partial_result(scan_id);
        let analysis = analyze_entries(&result.entries);
        registry.complete_session(scan_id, result, analysis);
    }

    #[test]
    fn duplicate_detection_rejects_missing_or_failed_scans() {
        let registry = ScanRegistry::new();
        assert_eq!(
            registry.begin_duplicate_detection("unknown-scan").err(),
            Some(DuplicateStartError::Unavailable)
        );

        let (failed_id, _token) = registry.create_session();
        complete_failed(&registry, &failed_id);
        assert_eq!(
            registry.begin_duplicate_detection(&failed_id).err(),
            Some(DuplicateStartError::Unavailable)
        );
    }

    #[test]
    fn duplicate_jobs_are_isolated_by_scan_session() {
        let registry = ScanRegistry::new();
        let (first_id, _first_scan_token) = registry.create_session();
        let (second_id, _second_scan_token) = registry.create_session();
        complete_partial(&registry, &first_id);
        complete_partial(&registry, &second_id);

        let (first_result, first_token) = registry
            .begin_duplicate_detection(&first_id)
            .expect("first partial scan should allow duplicate detection");
        let (second_result, second_token) = registry
            .begin_duplicate_detection(&second_id)
            .expect("second partial scan should allow duplicate detection");
        assert_eq!(first_result.scan_id, first_id);
        assert_eq!(second_result.scan_id, second_id);
        assert!(!Arc::ptr_eq(&first_token, &second_token));
        assert!(registry.get_duplicate_report(&first_id).is_none());

        assert!(registry.cancel_duplicate_detection(&first_id));
        assert!(first_token.is_cancelled());
        assert!(!second_token.is_cancelled());

        let first_report =
            failed_duplicate_report(first_id.clone(), ScanStatus::Partial, "fixture");
        let second_report =
            failed_duplicate_report(second_id.clone(), ScanStatus::Partial, "fixture");
        assert!(registry.complete_duplicate_detection(&first_id, &first_token, first_report));
        assert!(registry.complete_duplicate_detection(&second_id, &second_token, second_report));

        let cached = registry
            .get_duplicate_report(&first_id)
            .expect("completed duplicate report should be cached");
        assert_eq!(cached.scan_id, first_id);
        assert_eq!(
            registry
                .get_duplicate_report(&second_id)
                .map(|report| report.scan_id),
            Some(second_id.clone())
        );
        assert!(!registry.cancel_duplicate_detection(&first_id));
        assert!(!registry.cancel_duplicate_detection(&second_id));
    }

    #[test]
    fn replacement_duplicate_job_invalidates_stale_workers() {
        let registry = ScanRegistry::new();
        let (scan_id, _scan_token) = registry.create_session();
        complete_partial(&registry, &scan_id);
        let (_result, stale_token) = registry
            .begin_duplicate_detection(&scan_id)
            .expect("partial scan should start duplicate detection");
        let (_result, current_token) = registry
            .begin_duplicate_detection(&scan_id)
            .expect("replacement detection should start");

        assert!(stale_token.is_cancelled());
        assert!(!current_token.is_cancelled());

        let stale_report = failed_duplicate_report(scan_id.clone(), ScanStatus::Partial, "stale");
        assert!(!registry.complete_duplicate_detection(&scan_id, &stale_token, stale_report));
        assert!(registry.get_duplicate_report(&scan_id).is_none());

        let current_report =
            failed_duplicate_report(scan_id.clone(), ScanStatus::Partial, "current");
        assert!(registry.complete_duplicate_detection(&scan_id, &current_token, current_report));
        assert_eq!(
            registry
                .get_duplicate_report(&scan_id)
                .and_then(|report| report.failure_message),
            Some("current".into())
        );
    }

    #[test]
    fn aborted_duplicate_job_is_no_longer_cancellable() {
        let registry = ScanRegistry::new();
        let (scan_id, _scan_token) = registry.create_session();
        complete_partial(&registry, &scan_id);
        let (_result, token) = registry
            .begin_duplicate_detection(&scan_id)
            .expect("partial scan should start duplicate detection");

        registry.abort_duplicate_detection(&scan_id, &token);

        assert!(!registry.cancel_duplicate_detection(&scan_id));
        assert!(!token.is_cancelled());
    }

    #[test]
    fn evicting_a_scan_cancels_duplicate_work_and_removes_cached_report() {
        let registry = ScanRegistry::new();
        let (oldest_id, _oldest_scan_token) = registry.create_session();
        complete_partial(&registry, &oldest_id);
        let (_result, duplicate_token) = registry
            .begin_duplicate_detection(&oldest_id)
            .expect("partial scan should start duplicate detection");

        for _ in 0..MAX_COMPLETED_SESSIONS {
            let (scan_id, _token) = registry.create_session();
            complete_partial(&registry, &scan_id);
        }

        assert!(duplicate_token.is_cancelled());
        assert!(registry.get_report(&oldest_id, 10).is_none());
        assert!(registry.get_duplicate_report(&oldest_id).is_none());
        assert!(!registry.cancel_duplicate_detection(&oldest_id));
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

#[cfg(test)]
#[path = "session_cleanup_tests.rs"]
mod cleanup_tests;
