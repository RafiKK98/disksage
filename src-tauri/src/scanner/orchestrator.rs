use crate::models::{
    ScanEntry, ScanEntryKind, ScanIssue, ScanProgress, ScanResult, ScanStatus, ScanSummary,
};
use crate::scanner::cancellation::CancellationToken;
use crate::scanner::error::ScanError;
use crate::scanner::traversal::{
    TraversalItem, directory_entry, display_path, read_directory, relative_path_within_root,
    system_time_to_ms, validate_root,
};
use std::collections::VecDeque;
use std::fs;
use std::panic::{self, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

const MAX_WORKERS: usize = 8;
const DEFAULT_PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

type ProgressCallback = Arc<dyn Fn(ScanProgress) + Send + Sync>;

#[derive(Debug, Clone)]
pub struct ScanOptions {
    pub worker_count: usize,
    pub progress_interval: Duration,
}

impl Default for ScanOptions {
    fn default() -> Self {
        let worker_count = thread::available_parallelism()
            .map(|count| count.get())
            .unwrap_or(1)
            .clamp(1, MAX_WORKERS);

        Self {
            worker_count,
            progress_interval: DEFAULT_PROGRESS_INTERVAL,
        }
    }
}

struct SharedState {
    queue: VecDeque<PathBuf>,
    pending: usize,
    entries: Vec<ScanEntry>,
    issues: Vec<ScanIssue>,
    file_count: u64,
    directory_count: u64,
    total_bytes: u64,
    current_path: Option<String>,
    last_progress_emit: Instant,
}

impl SharedState {
    fn new(root_path: PathBuf, root_entry: ScanEntry, now: Instant) -> Self {
        let mut queue = VecDeque::new();
        queue.push_back(root_path);

        Self {
            queue,
            pending: 1,
            entries: vec![root_entry],
            issues: Vec::new(),
            file_count: 0,
            directory_count: 1,
            total_bytes: 0,
            current_path: None,
            last_progress_emit: now,
        }
    }

    fn progress(&self, started: Instant) -> ScanProgress {
        ScanProgress {
            files_scanned: self.file_count,
            directories_scanned: self.directory_count,
            bytes_scanned: self.total_bytes,
            issues_count: self.issues.len() as u64,
            current_path: self.current_path.clone(),
            elapsed_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        }
    }
}

fn lock_state(state: &Mutex<SharedState>) -> MutexGuard<'_, SharedState> {
    state.lock().unwrap_or_else(PoisonError::into_inner)
}

fn wait_for_work<'a>(
    condvar: &Condvar,
    guard: MutexGuard<'a, SharedState>,
) -> MutexGuard<'a, SharedState> {
    condvar.wait(guard).unwrap_or_else(PoisonError::into_inner)
}

fn emit_progress(
    state: &Mutex<SharedState>,
    started: Instant,
    interval: Duration,
    force: bool,
    callback: &ProgressCallback,
) {
    let snapshot = {
        let mut guard = lock_state(state);
        let now = Instant::now();

        if !force && now.duration_since(guard.last_progress_emit) < interval {
            return;
        }

        guard.last_progress_emit = now;
        guard.progress(started)
    };

    callback(snapshot);
}

fn worker_loop(
    root: PathBuf,
    cancellation: Arc<CancellationToken>,
    state: Arc<Mutex<SharedState>>,
    condvar: Arc<Condvar>,
    started: Instant,
    interval: Duration,
    callback: ProgressCallback,
) {
    loop {
        if cancellation.is_cancelled() {
            break;
        }

        let directory = {
            let mut guard = lock_state(&state);

            loop {
                if cancellation.is_cancelled() {
                    break None;
                }

                if let Some(directory) = guard.queue.pop_front() {
                    break Some(directory);
                }

                if guard.pending == 0 {
                    break None;
                }

                guard = wait_for_work(&condvar, guard);
            }
        };

        let Some(directory) = directory else {
            break;
        };

        let directory_relative =
            relative_path_within_root(&root, &directory).unwrap_or_else(|| ".".to_string());
        {
            let mut guard = lock_state(&state);
            guard.current_path = Some(directory_relative);
        }
        emit_progress(&state, started, interval, false, &callback);

        read_directory(&directory, &root, &cancellation, |item| match item {
            TraversalItem::Entry {
                entry,
                child_directory,
            } => {
                {
                    let mut guard = lock_state(&state);
                    match entry.kind {
                        ScanEntryKind::File => {
                            guard.file_count = guard.file_count.saturating_add(1);
                            guard.total_bytes = guard.total_bytes.saturating_add(entry.size_bytes);
                        }
                        ScanEntryKind::Directory => {
                            guard.directory_count = guard.directory_count.saturating_add(1);
                        }
                    }
                    guard.entries.push(entry);

                    if let Some(child) = child_directory {
                        guard.queue.push_back(child);
                        guard.pending = guard.pending.saturating_add(1);
                        condvar.notify_one();
                    }
                }
                emit_progress(&state, started, interval, false, &callback);
            }
            TraversalItem::Issue(issue) => {
                lock_state(&state).issues.push(issue);
                emit_progress(&state, started, interval, false, &callback);
            }
        });

        {
            let mut guard = lock_state(&state);
            guard.pending = guard.pending.saturating_sub(1);
            condvar.notify_all();
        }
        emit_progress(&state, started, interval, false, &callback);
    }
}

pub(crate) fn determine_status(
    cancelled: bool,
    has_errors: bool,
    worker_failed: bool,
) -> ScanStatus {
    if worker_failed {
        ScanStatus::Failed
    } else if cancelled {
        ScanStatus::Cancelled
    } else if has_errors {
        ScanStatus::Partial
    } else {
        ScanStatus::Completed
    }
}

pub fn scan_directory<F>(
    scan_id: impl Into<String>,
    root: &Path,
    cancellation: Arc<CancellationToken>,
    options: &ScanOptions,
    on_progress: F,
) -> Result<ScanResult, ScanError>
where
    F: Fn(ScanProgress) + Send + Sync + 'static,
{
    let canonical_root = validate_root(root)?;
    let display_root = display_path(&canonical_root);
    let started = Instant::now();
    let started_at_ms = system_time_to_ms(SystemTime::now()).unwrap_or(0);
    let root_metadata =
        fs::symlink_metadata(&canonical_root).map_err(|error| ScanError::RootUnavailable {
            path: canonical_root.clone(),
            message: error.to_string(),
        })?;
    let root_entry = directory_entry(&canonical_root, &root_metadata, ".".into());
    let state = Arc::new(Mutex::new(SharedState::new(
        canonical_root.clone(),
        root_entry,
        started,
    )));
    let condvar = Arc::new(Condvar::new());
    let callback: ProgressCallback = Arc::new(on_progress);
    let worker_count = options.worker_count.clamp(1, MAX_WORKERS);
    let interval = options.progress_interval;
    let worker_failed = Arc::new(AtomicBool::new(false));

    emit_progress(&state, started, interval, true, &callback);

    let mut handles: Vec<thread::JoinHandle<()>> = Vec::with_capacity(worker_count);

    for index in 0..worker_count {
        let worker_root = canonical_root.clone();
        let worker_cancellation = Arc::clone(&cancellation);
        let failure_cancellation = Arc::clone(&cancellation);
        let worker_state = Arc::clone(&state);
        let worker_condvar = Arc::clone(&condvar);
        let failure_condvar = Arc::clone(&condvar);
        let worker_callback = Arc::clone(&callback);
        let worker_failure_flag = Arc::clone(&worker_failed);

        let handle = match thread::Builder::new()
            .name(format!("disksage-scan-worker-{index}"))
            .spawn(move || {
                let outcome = panic::catch_unwind(AssertUnwindSafe(|| {
                    worker_loop(
                        worker_root,
                        worker_cancellation,
                        worker_state,
                        worker_condvar,
                        started,
                        interval,
                        worker_callback,
                    );
                }));

                if outcome.is_err() {
                    worker_failure_flag.store(true, Ordering::SeqCst);
                    failure_cancellation.cancel();
                    failure_condvar.notify_all();
                }
            }) {
            Ok(handle) => handle,
            Err(error) => {
                cancellation.cancel();
                condvar.notify_all();
                for handle in handles {
                    let _ = handle.join();
                }

                return Err(ScanError::WorkerSetup {
                    message: format!("Could not start a scan worker: {error}"),
                });
            }
        };

        handles.push(handle);
    }

    for handle in handles {
        if handle.join().is_err() {
            worker_failed.store(true, Ordering::SeqCst);
        }
    }

    let failed = worker_failed.load(Ordering::SeqCst);
    emit_progress(&state, started, interval, true, &callback);

    let finished_at_ms = system_time_to_ms(SystemTime::now()).unwrap_or(started_at_ms);
    let duration_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let (entries, issues, file_count, directory_count, total_bytes) = {
        let mut guard = lock_state(&state);
        (
            std::mem::take(&mut guard.entries),
            std::mem::take(&mut guard.issues),
            guard.file_count,
            guard.directory_count,
            guard.total_bytes,
        )
    };
    let issue_count = issues.len() as u64;
    let error_count = issues.iter().filter(|issue| issue.is_error()).count() as u64;
    let warning_count = issue_count.saturating_sub(error_count);
    let status = determine_status(cancellation.is_cancelled(), error_count > 0, failed);
    let failure_message = failed.then(|| "A scan worker stopped unexpectedly.".to_string());
    let summary = ScanSummary {
        root: display_root,
        status,
        file_count,
        directory_count,
        total_bytes,
        issue_count,
        error_count,
        warning_count,
        started_at_ms,
        finished_at_ms,
        duration_ms,
    };

    Ok(ScanResult {
        scan_id: scan_id.into(),
        summary,
        entries,
        issues,
        failure_message,
    })
}

pub fn failed_result(
    scan_id: String,
    root: String,
    failure_message: String,
    started_at_ms: i64,
    duration_ms: u64,
) -> ScanResult {
    let finished_at_ms =
        started_at_ms.saturating_add(i64::try_from(duration_ms).unwrap_or(i64::MAX));
    let summary = ScanSummary {
        root,
        status: ScanStatus::Failed,
        file_count: 0,
        directory_count: 0,
        total_bytes: 0,
        issue_count: 0,
        error_count: 0,
        warning_count: 0,
        started_at_ms,
        finished_at_ms,
        duration_ms,
    };

    ScanResult {
        scan_id,
        summary,
        entries: Vec::new(),
        issues: Vec::new(),
        failure_message: Some(failure_message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::ScanIssueKind;
    use crate::scanner::test_support::{create_directory_link, remove_directory_link};
    use std::sync::Mutex;

    fn write_file(root: &Path, relative_path: &str, contents: &[u8]) {
        let path = root.join(relative_path);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("fixture parent directory should be created");
        }
        fs::write(path, contents).expect("fixture file should be written");
    }

    fn create_nested_fixture() -> tempfile::TempDir {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let root = temp.path();
        fs::create_dir_all(root.join("empty")).expect("empty fixture directory should be created");
        write_file(root, "root-file.txt", b"root");
        write_file(root, "empty-file", b"");
        write_file(root, "nested/c.md", b"abc");
        write_file(root, "nested/deep/a.txt", b"hello");
        write_file(root, "nested/deep/b.bin", b"1234567");
        temp
    }

    fn test_options(worker_count: usize) -> ScanOptions {
        ScanOptions {
            worker_count,
            progress_interval: Duration::ZERO,
        }
    }

    #[test]
    fn scans_nested_directories_and_collects_metadata() {
        let temp = create_nested_fixture();
        let token = Arc::new(CancellationToken::new());
        let snapshots = Arc::new(Mutex::new(Vec::new()));
        let callback_snapshots = Arc::clone(&snapshots);

        let result = scan_directory(
            "scan-nested",
            temp.path(),
            token,
            &test_options(2),
            move |progress| {
                callback_snapshots
                    .lock()
                    .expect("progress lock should be available")
                    .push(progress);
            },
        )
        .expect("fixture scan should succeed");

        assert_eq!(result.scan_id, "scan-nested");
        assert_eq!(result.summary.status, ScanStatus::Completed);
        assert_eq!(result.summary.file_count, 5);
        assert_eq!(result.summary.directory_count, 4);
        assert_eq!(result.summary.total_bytes, 19);
        assert_eq!(result.summary.issue_count, 0);
        assert_eq!(result.summary.error_count, 0);
        assert_eq!(result.summary.warning_count, 0);
        assert_eq!(result.issues.len(), 0);
        assert_eq!(result.entries.len(), 9);

        let root_entry = result
            .entries
            .iter()
            .find(|entry| entry.relative_path == ".")
            .expect("root directory entry should exist");
        assert_eq!(root_entry.kind, ScanEntryKind::Directory);
        assert_eq!(root_entry.absolute_path, result.summary.root);

        let empty_entries = result
            .entries
            .iter()
            .filter(|entry| entry.relative_path == "empty")
            .collect::<Vec<_>>();
        assert_eq!(empty_entries.len(), 1);
        assert_eq!(empty_entries[0].kind, ScanEntryKind::Directory);

        let file_entry = result
            .entries
            .iter()
            .find(|entry| entry.relative_path == "nested/deep/a.txt")
            .expect("nested file entry should exist");
        assert_eq!(file_entry.kind, ScanEntryKind::File);
        assert_eq!(file_entry.name, "a.txt");
        assert_eq!(file_entry.extension.as_deref(), Some("txt"));
        assert_eq!(file_entry.size_bytes, 5);
        assert!(file_entry.modified_at_ms.is_some());
        assert!(file_entry.absolute_path.ends_with("a.txt"));
        assert!(!file_entry.relative_path.contains('\\'));

        let snapshots = snapshots.lock().expect("progress lock should be available");
        assert!(!snapshots.is_empty());
        let last = snapshots
            .last()
            .expect("final progress snapshot should exist");
        assert_eq!(last.files_scanned, 5);
        assert_eq!(last.directories_scanned, 4);
        assert_eq!(last.bytes_scanned, 19);
        assert_eq!(last.issues_count, 0);
    }

    #[test]
    fn empty_directory_is_a_complete_scan_of_the_root() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let token = Arc::new(CancellationToken::new());

        let result = scan_directory("scan-empty", temp.path(), token, &test_options(2), |_| {})
            .expect("empty directory scan should succeed");

        assert_eq!(result.summary.status, ScanStatus::Completed);
        assert_eq!(result.summary.file_count, 0);
        assert_eq!(result.summary.directory_count, 1);
        assert_eq!(result.summary.total_bytes, 0);
        assert_eq!(result.entries.len(), 1);
        assert_eq!(result.entries[0].relative_path, ".");
        assert_eq!(result.entries[0].kind, ScanEntryKind::Directory);
        assert_eq!(result.issues.len(), 0);
    }

    #[test]
    fn cancellation_stops_an_active_scan_without_reporting_completion() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        for index in 0..20 {
            write_file(
                temp.path(),
                &format!("dir-{index:02}/file-{index:02}.txt"),
                b"data",
            );
        }
        let token = Arc::new(CancellationToken::new());
        let callback_token = Arc::clone(&token);

        let result = scan_directory(
            "scan-cancel",
            temp.path(),
            token,
            &test_options(1),
            move |progress| {
                if progress.files_scanned >= 3 {
                    callback_token.cancel();
                }
            },
        )
        .expect("cancelled scan should still produce a result");

        assert_eq!(result.summary.status, ScanStatus::Cancelled);
        assert_eq!(result.summary.file_count, 3);
        assert!(result.summary.file_count < 20);
        assert_eq!(result.summary.issue_count, 0);
    }

    #[test]
    fn pre_cancelled_scan_does_not_traverse_files() {
        let temp = create_nested_fixture();
        let token = Arc::new(CancellationToken::new());
        token.cancel();

        let result = scan_directory(
            "scan-pre-cancelled",
            temp.path(),
            token,
            &test_options(2),
            |_| {},
        )
        .expect("pre-cancelled scan should produce a result");

        assert_eq!(result.summary.status, ScanStatus::Cancelled);
        assert_eq!(result.summary.file_count, 0);
        assert_eq!(result.summary.directory_count, 1);
        assert_eq!(result.summary.total_bytes, 0);
        assert_eq!(result.entries.len(), 1);
    }

    #[test]
    fn symbolic_links_are_skipped_and_cannot_escape_the_root() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let root = temp.path().join("root");
        let outside = temp.path().join("outside");
        let link = root.join("outside-link");
        fs::create_dir_all(&root).expect("root fixture should be created");
        fs::create_dir_all(&outside).expect("outside fixture should be created");
        write_file(&root, "inside.txt", b"inside");
        write_file(&outside, "secret.txt", b"secret-outside");

        if create_directory_link(&link, &outside).is_err() {
            eprintln!("Skipping directory link scan test on this platform.");
            return;
        }

        let result = scan_directory(
            "scan-boundary",
            &root,
            Arc::new(CancellationToken::new()),
            &test_options(2),
            |_| {},
        )
        .expect("bounded scan should succeed");

        let _ = remove_directory_link(&link);

        assert_eq!(result.summary.status, ScanStatus::Completed);
        assert_eq!(result.summary.file_count, 1);
        assert_eq!(result.summary.directory_count, 1);
        assert_eq!(result.summary.total_bytes, 6);
        assert_eq!(result.summary.issue_count, 1);
        assert_eq!(result.summary.error_count, 0);
        assert_eq!(result.summary.warning_count, 1);
        assert_eq!(result.issues.len(), 1);
        assert_eq!(result.issues[0].kind, ScanIssueKind::SymlinkSkipped);
        assert_eq!(result.issues[0].path, "outside-link");
        assert!(
            result
                .entries
                .iter()
                .all(|entry| !entry.relative_path.contains("secret"))
        );
        assert!(
            result
                .entries
                .iter()
                .all(|entry| entry.relative_path != "outside-link")
        );
    }

    #[test]
    fn missing_root_returns_a_scanner_error() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let missing = temp.path().join("missing");

        let result = scan_directory(
            "scan-missing",
            &missing,
            Arc::new(CancellationToken::new()),
            &test_options(1),
            |_| {},
        );

        assert_eq!(result, Err(ScanError::RootNotFound { path: missing }));
    }

    #[test]
    fn status_distinguishes_partial_cancelled_and_failed_scans() {
        assert_eq!(determine_status(false, false, false), ScanStatus::Completed);
        assert_eq!(determine_status(false, true, false), ScanStatus::Partial);
        assert_eq!(determine_status(true, false, false), ScanStatus::Cancelled);
        assert_eq!(determine_status(true, true, true), ScanStatus::Failed);
    }

    #[test]
    fn failed_result_preserves_failure_details() {
        let result = failed_result(
            "scan-failed".into(),
            "C:\\fixture".into(),
            "The scan stopped unexpectedly.".into(),
            1_000,
            25,
        );

        assert_eq!(result.scan_id, "scan-failed");
        assert_eq!(result.summary.status, ScanStatus::Failed);
        assert_eq!(result.summary.started_at_ms, 1_000);
        assert_eq!(result.summary.finished_at_ms, 1_025);
        assert_eq!(result.summary.duration_ms, 25);
        assert_eq!(
            result.failure_message.as_deref(),
            Some("The scan stopped unexpectedly.")
        );
        assert!(result.entries.is_empty());
    }
}
