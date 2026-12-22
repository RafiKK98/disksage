use crate::models::{ScanReport, ScanResult};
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

#[derive(Default)]
struct RegistryState {
    active: HashMap<String, Arc<CancellationToken>>,
    completed: HashMap<String, Arc<ScanResult>>,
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

    pub fn complete_session(&self, scan_id: &str, result: ScanResult) {
        let mut state = lock_state(&self.inner.state);
        state.active.remove(scan_id);

        let inserted = state
            .completed
            .insert(scan_id.to_string(), Arc::new(result))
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
        let result = {
            let state = lock_state(&self.inner.state);
            state.completed.get(scan_id).cloned()?
        };

        Some(result.report(issue_limit))
    }
}

fn lock_state(state: &Mutex<RegistryState>) -> MutexGuard<'_, RegistryState> {
    state.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use super::*;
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

        registry.complete_session(&first_id, sample_result(&first_id));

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
            registry.complete_session(&scan_id, sample_result(&scan_id));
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
        registry.complete_session(&scan_id, sample_result(&scan_id));

        let report = registry
            .get_report(&scan_id, 0)
            .expect("completed session should be available");

        assert!(report.issues.is_empty());
        assert_eq!(report.failure_message.as_deref(), Some("synthetic failure"));
    }
}
