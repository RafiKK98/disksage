use super::*;
use crate::models::{
    DuplicateGroup, DuplicateReport, DuplicateStatus, ScanEntry, ScanEntryKind, ScanIssue,
    ScanStatus, ScanSummary,
};
use crate::operations::trash::{TrashError, TrashErrorKind};
use crate::scanner::test_support::{create_directory_link, remove_directory_link};
use std::sync::{Arc, Mutex};

struct NoopBackend;

impl TrashBackend for NoopBackend {
    fn move_to_trash(&self, _path: &Path) -> Result<(), TrashError> {
        Ok(())
    }
}

struct FakeBackend {
    calls: Mutex<Vec<PathBuf>>,
    fail_name: Option<String>,
    panic_name: Option<String>,
    cancel_after_move: Option<Arc<CancellationToken>>,
}

impl FakeBackend {
    fn new() -> Self {
        Self {
            calls: Mutex::new(Vec::new()),
            fail_name: None,
            panic_name: None,
            cancel_after_move: None,
        }
    }

    fn failing_on(name: &str) -> Self {
        Self {
            fail_name: Some(name.to_string()),
            ..Self::new()
        }
    }

    fn cancelling_after_move(token: Arc<CancellationToken>) -> Self {
        Self {
            cancel_after_move: Some(token),
            ..Self::new()
        }
    }

    fn calls(&self) -> Vec<PathBuf> {
        self.calls
            .lock()
            .expect("calls mutex should not poison")
            .clone()
    }
}

impl TrashBackend for FakeBackend {
    fn move_to_trash(&self, path: &Path) -> Result<(), TrashError> {
        self.calls
            .lock()
            .expect("calls mutex should not poison")
            .push(path.to_path_buf());
        let name = path
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_default();
        if self.panic_name.as_deref() == Some(name.as_str()) {
            panic!("simulated trash backend panic");
        }
        if self.fail_name.as_deref() == Some(name.as_str()) {
            return Err(TrashError {
                kind: TrashErrorKind::Failed,
                message: "simulated trash failure".into(),
            });
        }
        fs::remove_file(path).map_err(|error| TrashError {
            kind: TrashErrorKind::Failed,
            message: error.to_string(),
        })?;
        if let Some(token) = &self.cancel_after_move {
            token.cancel();
        }
        Ok(())
    }
}

fn write_fixture(root: &Path, relative_path: &str, contents: &[u8]) -> PathBuf {
    let path = root.join(relative_path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("fixture parent should be created");
    }
    fs::write(&path, contents).expect("fixture file should be written");
    path
}

fn fixture_result(scan_id: &str, root: &Path, files: &[&str]) -> ScanResult {
    let entries = files
        .iter()
        .map(|relative_path| {
            let path = root.join(relative_path);
            let metadata = fs::metadata(&path).expect("fixture metadata should be readable");
            ScanEntry {
                relative_path: (*relative_path).into(),
                absolute_path: path.to_string_lossy().into_owned(),
                name: path
                    .file_name()
                    .map(|value| value.to_string_lossy().into_owned())
                    .unwrap_or_else(|| (*relative_path).to_string()),
                kind: ScanEntryKind::File,
                extension: None,
                size_bytes: metadata.len(),
                modified_at_ms: metadata
                    .modified()
                    .ok()
                    .and_then(crate::scanner::system_time_to_ms),
                created_at_ms: None,
            }
        })
        .collect::<Vec<_>>();
    let total_bytes = entries.iter().map(|entry| entry.size_bytes).sum::<u64>();
    ScanResult {
        scan_id: scan_id.into(),
        summary: ScanSummary {
            root: root.to_string_lossy().into_owned(),
            status: ScanStatus::Completed,
            file_count: entries.len() as u64,
            directory_count: 0,
            total_bytes,
            issue_count: 0,
            error_count: 0,
            warning_count: 0,
            started_at_ms: 100,
            finished_at_ms: 120,
            duration_ms: 20,
        },
        entries,
        issues: Vec::<ScanIssue>::new(),
        failure_message: None,
    }
}

fn fixture_group(hash: &str, root: &Path, relative_paths: &[&str]) -> DuplicateGroup {
    let mut files = relative_paths
        .iter()
        .map(|relative_path| {
            let path = root.join(relative_path);
            let metadata = fs::metadata(&path).expect("fixture metadata should be readable");
            let file = File::open(&path).expect("fixture file should be openable");
            let identity =
                physical_identity(&file, &metadata).expect("identity should be available");
            let links = hard_link_count(&file, &metadata).expect("link count should be available");
            DuplicateFile {
                relative_path: (*relative_path).into(),
                name: path
                    .file_name()
                    .map(|value| value.to_string_lossy().into_owned())
                    .unwrap_or_else(|| (*relative_path).to_string()),
                size_bytes: metadata.len(),
                modified_at_ms: metadata
                    .modified()
                    .ok()
                    .and_then(crate::scanner::system_time_to_ms),
                hard_link: links > 1,
                physical_group: 0,
                physical_id: Some(identity),
            }
        })
        .collect::<Vec<_>>();

    let mut counts: HashMap<FileIdentity, usize> = HashMap::new();
    for file in &files {
        *counts
            .entry(file.physical_id.expect("fixture identity should exist"))
            .or_default() += 1;
    }
    let mut groups: HashMap<FileIdentity, u32> = HashMap::new();
    for file in &mut files {
        let identity = file.physical_id.expect("fixture identity should exist");
        let next = groups.len() as u32;
        let physical_group = *groups.entry(identity).or_insert(next);
        file.physical_group = physical_group;
        file.hard_link = counts.get(&identity).copied().unwrap_or(0) > 1;
    }

    let size_bytes = files.first().map(|file| file.size_bytes).unwrap_or(0);
    let physical_file_count = groups.len() as u64;
    DuplicateGroup {
        hash: hash.into(),
        size_bytes,
        file_count: files.len() as u64,
        physical_file_count,
        files,
        reclaimable_bytes: size_bytes.saturating_mul(physical_file_count.saturating_sub(1)),
        files_truncated: false,
    }
}

fn fixture_report(scan_id: &str, groups: Vec<DuplicateGroup>) -> DuplicateReport {
    let total_reclaimable_bytes = groups
        .iter()
        .map(|group| group.reclaimable_bytes)
        .sum::<u64>();
    let candidate_file_count = groups.iter().map(|group| group.file_count).sum::<u64>();
    let hashed_bytes = groups
        .iter()
        .map(|group| group.size_bytes.saturating_mul(group.file_count))
        .sum::<u64>();
    DuplicateReport {
        scan_id: scan_id.into(),
        scan_status: ScanStatus::Completed,
        status: DuplicateStatus::Completed,
        total_group_count: groups.len() as u64,
        total_reclaimable_bytes,
        groups,
        groups_truncated: false,
        candidate_file_count,
        hashed_file_count: candidate_file_count,
        hashed_bytes,
        issues: Vec::new(),
        total_issue_count: 0,
        failure_message: None,
    }
}

fn target_for(group: &DuplicateGroup, relative_path: &str) -> CleanupTarget {
    CleanupTarget {
        group_hash: group.hash.clone(),
        size_bytes: group.size_bytes,
        relative_path: relative_path.into(),
    }
}

fn plan_for(
    result: &ScanResult,
    report: &DuplicateReport,
    targets: &[CleanupTarget],
) -> CleanupPlan {
    build_cleanup_plan("cleanup-1".into(), &result.scan_id, result, report, targets)
        .expect("cleanup plan should be valid")
}

fn trashed_report(cleanup_id: &str, scan_id: &str, relative_paths: &[&str]) -> CleanupReport {
    CleanupReport {
        cleanup_id: cleanup_id.into(),
        scan_id: scan_id.into(),
        status: CleanupStatus::Completed,
        started_at_ms: 100,
        finished_at_ms: 120,
        duration_ms: 20,
        total_targets: relative_paths.len() as u64,
        trashed_count: relative_paths.len() as u64,
        failed_count: 0,
        cancelled_count: 0,
        selected_bytes: 0,
        reclaimable_bytes: 0,
        outcomes: relative_paths
            .iter()
            .map(|relative_path| CleanupOutcome {
                group_hash: "group-1".into(),
                relative_path: (*relative_path).into(),
                name: (*relative_path).into(),
                size_bytes: 8,
                status: CleanupOutcomeStatus::Trashed,
                reason: None,
                message: None,
                space_reclaimable_bytes: 0,
            })
            .collect(),
    }
}

#[test]
fn plan_rejects_duplicate_unknown_and_last_copy_targets() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    write_fixture(temp.path(), "a.txt", b"same");
    write_fixture(temp.path(), "b.txt", b"same");
    let result = fixture_result("scan-1", temp.path(), &["a.txt", "b.txt"]);
    let group = fixture_group("group-1", temp.path(), &["a.txt", "b.txt"]);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);

    assert!(
        build_cleanup_plan(
            "cleanup-1".into(),
            "scan-1",
            &result,
            &report,
            &[target_for(&group, "a.txt"), target_for(&group, "a.txt")],
        )
        .unwrap_err()
        .contains("more than once")
    );
    assert!(
        build_cleanup_plan(
            "cleanup-1".into(),
            "scan-1",
            &result,
            &report,
            &[target_for(&group, "missing.txt")],
        )
        .unwrap_err()
        .contains("no longer part")
    );
    assert!(
        build_cleanup_plan(
            "cleanup-1".into(),
            "scan-1",
            &result,
            &report,
            &[target_for(&group, "a.txt"), target_for(&group, "b.txt")],
        )
        .unwrap_err()
        .contains("keep at least one")
    );
}

#[test]
fn plan_rejects_traversal_paths() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    write_fixture(temp.path(), "a.txt", b"same");
    let result = fixture_result("scan-1", temp.path(), &["a.txt"]);
    let mut group = fixture_group("group-1", temp.path(), &["a.txt"]);
    group.files[0].relative_path = "../outside.txt".into();
    let report = fixture_report(&result.scan_id, vec![group.clone()]);

    let error = build_cleanup_plan(
        "cleanup-1".into(),
        "scan-1",
        &result,
        &report,
        &[target_for(&group, "../outside.txt")],
    )
    .unwrap_err();

    assert!(error.contains("not a safe relative path"));
}

#[test]
fn cleanup_moves_selected_copy_and_reclaims_its_size() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let original = write_fixture(temp.path(), "original.txt", b"duplicate bytes");
    let copy = write_fixture(temp.path(), "copy.txt", b"duplicate bytes");
    let size = fs::metadata(&copy).expect("metadata").len();
    let result = fixture_result("scan-1", temp.path(), &["original.txt", "copy.txt"]);
    let group = fixture_group("group-1", temp.path(), &["original.txt", "copy.txt"]);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(&result, &report, &[target_for(&group, "copy.txt")]);
    let backend = FakeBackend::new();
    let token = CancellationToken::new();
    let mut progress = Vec::new();

    let cleanup = execute_cleanup(&plan, &backend, &token, |snapshot| {
        progress.push(snapshot);
    });

    assert_eq!(cleanup.status, CleanupStatus::Completed);
    assert_eq!(cleanup.trashed_count, 1);
    assert_eq!(cleanup.failed_count, 0);
    assert_eq!(cleanup.selected_bytes, size);
    assert_eq!(cleanup.reclaimable_bytes, size);
    assert_eq!(cleanup.outcomes[0].status, CleanupOutcomeStatus::Trashed);
    assert_eq!(cleanup.outcomes[0].space_reclaimable_bytes, size);
    assert!(original.exists());
    assert!(!copy.exists());
    assert_eq!(backend.calls().len(), 1);
    assert!(!progress.is_empty());
    assert_eq!(progress.last().map(|item| item.processed_targets), Some(1));
}

#[test]
fn cleanup_does_not_claim_success_when_the_selected_file_remains_present() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let original = write_fixture(temp.path(), "original.txt", b"duplicate bytes");
    let copy = write_fixture(temp.path(), "copy.txt", b"duplicate bytes");
    let result = fixture_result("scan-1", temp.path(), &["original.txt", "copy.txt"]);
    let group = fixture_group("group-1", temp.path(), &["original.txt", "copy.txt"]);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(&result, &report, &[target_for(&group, "copy.txt")]);

    let cleanup = execute_cleanup(&plan, &NoopBackend, &CancellationToken::new(), |_| {});

    assert_eq!(cleanup.status, CleanupStatus::Failed);
    assert_eq!(cleanup.trashed_count, 0);
    assert_eq!(cleanup.failed_count, 1);
    assert_eq!(cleanup.reclaimable_bytes, 0);
    assert_eq!(
        cleanup.outcomes[0].reason,
        Some(CleanupFailureReason::TrashFailed)
    );
    assert!(
        cleanup.outcomes[0]
            .message
            .as_deref()
            .unwrap_or_default()
            .contains("still present")
    );
    assert!(original.exists());
    assert!(copy.exists());
}

#[test]
fn path_verification_distinguishes_present_absent_and_io_errors() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let file = write_fixture(temp.path(), "present.txt", b"bytes");
    let folder = temp.path().join("folder");
    fs::create_dir(&folder).expect("fixture directory should be created");

    assert!(path_still_exists(&file).expect("present file should verify"));
    assert!(path_still_exists(&folder).expect("present directory should verify"));
    fs::remove_file(&file).expect("fixture file should be removed");
    assert!(!path_still_exists(&file).expect("removed file should be absent"));
    assert!(
        !path_still_exists(&folder.join("missing.txt")).expect("missing path should be absent")
    );

    let invalid = Path::new("invalid\0path");
    assert!(path_still_exists(invalid).is_err());
}

#[test]
fn cleanup_keeps_last_copy_if_the_retained_file_changes_after_planning() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let selected = write_fixture(temp.path(), "selected.txt", b"same content");
    let keeper = write_fixture(temp.path(), "keeper.txt", b"same content");
    let result = fixture_result("scan-1", temp.path(), &["selected.txt", "keeper.txt"]);
    let group = fixture_group("group-1", temp.path(), &["selected.txt", "keeper.txt"]);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(&result, &report, &[target_for(&group, "selected.txt")]);
    fs::write(&keeper, b"changed content").expect("keeper should be modified");
    let backend = FakeBackend::new();

    let cleanup = execute_cleanup(&plan, &backend, &CancellationToken::new(), |_| {});

    assert_eq!(cleanup.status, CleanupStatus::Failed);
    assert_eq!(cleanup.trashed_count, 0);
    assert_eq!(cleanup.failed_count, 1);
    assert_eq!(
        cleanup.outcomes[0].reason,
        Some(CleanupFailureReason::KeeperUnavailable)
    );
    assert!(backend.calls().is_empty());
    assert!(selected.exists());
    assert!(keeper.exists());
}

#[test]
fn cleanup_does_not_move_a_file_changed_after_duplicate_detection() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let selected = write_fixture(temp.path(), "selected.txt", b"same content");
    write_fixture(temp.path(), "keeper.txt", b"same content");
    let result = fixture_result("scan-1", temp.path(), &["selected.txt", "keeper.txt"]);
    let group = fixture_group("group-1", temp.path(), &["selected.txt", "keeper.txt"]);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(&result, &report, &[target_for(&group, "selected.txt")]);
    fs::write(&selected, b"changed and longer").expect("selected target should be modified");
    let backend = FakeBackend::new();

    let cleanup = execute_cleanup(&plan, &backend, &CancellationToken::new(), |_| {});

    assert_eq!(cleanup.status, CleanupStatus::Failed);
    assert_eq!(
        cleanup.outcomes[0].reason,
        Some(CleanupFailureReason::Changed)
    );
    assert!(backend.calls().is_empty());
    assert!(selected.exists());
}

#[test]
fn cleanup_reports_partial_batch_when_one_target_is_missing_and_another_fails() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let missing = write_fixture(temp.path(), "a-missing.txt", b"same content");
    write_fixture(temp.path(), "b-fails.txt", b"same content");
    let success = write_fixture(temp.path(), "c-success.txt", b"same content");
    write_fixture(temp.path(), "keeper-1.txt", b"same content");
    write_fixture(temp.path(), "keeper-2.txt", b"same content");
    let paths = [
        "a-missing.txt",
        "b-fails.txt",
        "c-success.txt",
        "keeper-1.txt",
        "keeper-2.txt",
    ];
    let result = fixture_result("scan-1", temp.path(), &paths);
    let group = fixture_group("group-1", temp.path(), &paths);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(
        &result,
        &report,
        &[
            target_for(&group, "a-missing.txt"),
            target_for(&group, "b-fails.txt"),
            target_for(&group, "c-success.txt"),
        ],
    );
    fs::remove_file(&missing).expect("missing target should be removed");
    let backend = FakeBackend::failing_on("b-fails.txt");
    let size = fs::metadata(&success).expect("metadata").len();

    let cleanup = execute_cleanup(&plan, &backend, &CancellationToken::new(), |_| {});

    assert_eq!(cleanup.status, CleanupStatus::Partial);
    assert_eq!(cleanup.trashed_count, 1);
    assert_eq!(cleanup.failed_count, 2);
    assert_eq!(
        cleanup.outcomes[0].reason,
        Some(CleanupFailureReason::Missing)
    );
    assert_eq!(
        cleanup.outcomes[1].reason,
        Some(CleanupFailureReason::TrashFailed)
    );
    assert_eq!(cleanup.outcomes[2].status, CleanupOutcomeStatus::Trashed);
    assert_eq!(cleanup.outcomes[2].space_reclaimable_bytes, size);
    assert_eq!(cleanup.reclaimable_bytes, size);
    assert_eq!(backend.calls().len(), 2);
    assert!(!success.exists());
}

#[test]
fn cleanup_contains_a_backend_panic_to_the_affected_target() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    write_fixture(temp.path(), "a-panics.txt", b"same content");
    write_fixture(temp.path(), "b-good.txt", b"same content");
    write_fixture(temp.path(), "keeper.txt", b"same content");
    let paths = ["a-panics.txt", "b-good.txt", "keeper.txt"];
    let result = fixture_result("scan-1", temp.path(), &paths);
    let group = fixture_group("group-1", temp.path(), &paths);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(
        &result,
        &report,
        &[
            target_for(&group, "a-panics.txt"),
            target_for(&group, "b-good.txt"),
        ],
    );
    let mut backend = FakeBackend::new();
    backend.panic_name = Some("a-panics.txt".into());

    let cleanup = execute_cleanup(&plan, &backend, &CancellationToken::new(), |_| {});

    assert_eq!(cleanup.status, CleanupStatus::Partial);
    assert_eq!(cleanup.outcomes[0].status, CleanupOutcomeStatus::Failed);
    assert_eq!(
        cleanup.outcomes[0].reason,
        Some(CleanupFailureReason::TrashFailed)
    );
    assert_eq!(cleanup.outcomes[1].status, CleanupOutcomeStatus::Trashed);
    assert_eq!(backend.calls().len(), 2);
}

#[test]
fn cleanup_only_reclaims_hard_link_space_when_all_observed_links_are_trashed() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let first = write_fixture(temp.path(), "a-link.bin", b"linked bytes");
    let second = temp.path().join("b-link.bin");
    fs::hard_link(&first, &second).expect("hard link should be created");
    let independent = write_fixture(temp.path(), "copy.bin", b"linked bytes");
    let paths = ["a-link.bin", "b-link.bin", "copy.bin"];
    let result = fixture_result("scan-1", temp.path(), &paths);
    let group = fixture_group("group-1", temp.path(), &paths);
    assert_eq!(group.physical_file_count, 2);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);

    let partial_plan = plan_for(&result, &report, &[target_for(&group, "a-link.bin")]);
    let partial_cleanup = execute_cleanup(
        &partial_plan,
        &FakeBackend::new(),
        &CancellationToken::new(),
        |_| {},
    );
    assert_eq!(partial_cleanup.status, CleanupStatus::Completed);
    assert_eq!(partial_cleanup.trashed_count, 1);
    assert_eq!(partial_cleanup.reclaimable_bytes, 0);
    assert_eq!(partial_cleanup.outcomes[0].space_reclaimable_bytes, 0);
    assert!(second.exists());
    assert!(independent.exists());

    let temp = tempfile::tempdir().expect("temp directory should exist");
    let first = write_fixture(temp.path(), "a-link.bin", b"linked bytes");
    let second = temp.path().join("b-link.bin");
    fs::hard_link(&first, &second).expect("hard link should be created");
    write_fixture(temp.path(), "copy.bin", b"linked bytes");
    let size = fs::metadata(&first).expect("metadata").len();
    let result = fixture_result("scan-1", temp.path(), &paths);
    let group = fixture_group("group-1", temp.path(), &paths);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(
        &result,
        &report,
        &[
            target_for(&group, "a-link.bin"),
            target_for(&group, "b-link.bin"),
        ],
    );

    let cleanup = execute_cleanup(
        &plan,
        &FakeBackend::new(),
        &CancellationToken::new(),
        |_| {},
    );

    assert_eq!(cleanup.status, CleanupStatus::Completed);
    assert_eq!(cleanup.trashed_count, 2);
    assert_eq!(cleanup.selected_bytes, size * 2);
    assert_eq!(cleanup.reclaimable_bytes, size);
    assert_eq!(
        cleanup
            .outcomes
            .iter()
            .map(|outcome| outcome.space_reclaimable_bytes)
            .sum::<u64>(),
        size
    );
}

#[test]
fn cancellation_between_targets_preserves_confirmed_partial_results() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let first = write_fixture(temp.path(), "a.txt", b"same content");
    let second = write_fixture(temp.path(), "b.txt", b"same content");
    write_fixture(temp.path(), "keeper.txt", b"same content");
    let size = fs::metadata(&first).expect("metadata").len();
    let result = fixture_result("scan-1", temp.path(), &["a.txt", "b.txt", "keeper.txt"]);
    let group = fixture_group("group-1", temp.path(), &["a.txt", "b.txt", "keeper.txt"]);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(
        &result,
        &report,
        &[target_for(&group, "a.txt"), target_for(&group, "b.txt")],
    );
    let token = Arc::new(CancellationToken::new());
    let backend = FakeBackend::cancelling_after_move(Arc::clone(&token));

    let cleanup = execute_cleanup(&plan, &backend, &token, |_| {});

    assert_eq!(cleanup.status, CleanupStatus::Cancelled);
    assert_eq!(cleanup.trashed_count, 1);
    assert_eq!(cleanup.cancelled_count, 1);
    assert_eq!(cleanup.failed_count, 0);
    assert_eq!(cleanup.reclaimable_bytes, size);
    assert_eq!(cleanup.outcomes[0].status, CleanupOutcomeStatus::Trashed);
    assert_eq!(cleanup.outcomes[1].status, CleanupOutcomeStatus::Cancelled);
    assert_eq!(
        cleanup.outcomes[1].reason,
        Some(CleanupFailureReason::Cancelled)
    );
    assert_eq!(backend.calls().len(), 1);
    assert!(!first.exists());
    assert!(second.exists());
}

#[test]
fn cleanup_rejects_a_target_reached_through_a_directory_link() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let root = temp.path().join("root");
    let outside = temp.path().join("outside");
    fs::create_dir_all(&root).expect("root should exist");
    fs::create_dir_all(&outside).expect("outside should exist");
    write_fixture(&root, "keeper.txt", b"same content");
    write_fixture(&outside, "secret.txt", b"same content");
    let link = root.join("linked");
    create_directory_link(&link, &outside).expect("directory link should be created");

    let result = fixture_result("scan-1", &root, &["keeper.txt"]);
    let group = fixture_group("group-1", &root, &["keeper.txt", "linked/secret.txt"]);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(&result, &report, &[target_for(&group, "linked/secret.txt")]);
    let backend = FakeBackend::new();

    let cleanup = execute_cleanup(&plan, &backend, &CancellationToken::new(), |_| {});

    assert_eq!(cleanup.status, CleanupStatus::Failed);
    assert_eq!(
        cleanup.outcomes[0].reason,
        Some(CleanupFailureReason::UnsupportedEntry)
    );
    assert!(backend.calls().is_empty());
    assert!(outside.join("secret.txt").exists());
    remove_directory_link(&link).expect("directory link should be removed");
}

#[test]
fn cache_update_removes_trashed_files_and_recomputes_scan_and_duplicate_totals() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let original = write_fixture(temp.path(), "original.txt", b"same content");
    write_fixture(temp.path(), "copy-1.txt", b"same content");
    write_fixture(temp.path(), "copy-2.txt", b"same content");
    let size = fs::metadata(&original).expect("metadata").len();
    let paths = ["original.txt", "copy-1.txt", "copy-2.txt"];
    let result = fixture_result("scan-1", temp.path(), &paths);
    let group = fixture_group("group-1", temp.path(), &paths);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(
        &result,
        &report,
        &[
            target_for(&group, "copy-1.txt"),
            target_for(&group, "copy-2.txt"),
        ],
    );
    let cleanup = execute_cleanup(
        &plan,
        &FakeBackend::new(),
        &CancellationToken::new(),
        |_| {},
    );
    assert_eq!(cleanup.status, CleanupStatus::Completed);
    assert_eq!(cleanup.reclaimable_bytes, size * 2);

    let update = build_cleanup_cache_update(&result, &report, &cleanup);

    assert_eq!(update.scan_result.summary.file_count, 1);
    assert_eq!(update.scan_result.summary.total_bytes, size);
    assert_eq!(update.scan_result.entries.len(), 1);
    assert_eq!(update.scan_result.entries[0].relative_path, "original.txt");
    assert_eq!(update.analysis.file_count, 1);
    assert_eq!(update.analysis.total_bytes, size);
    assert!(update.duplicate_report.groups.is_empty());
    assert_eq!(update.duplicate_report.total_group_count, 0);
    assert_eq!(update.duplicate_report.total_reclaimable_bytes, 0);
}

#[test]
fn cache_update_keeps_remaining_duplicate_group_accurate_after_one_trash() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let original = write_fixture(temp.path(), "original.txt", b"same content");
    write_fixture(temp.path(), "copy.txt", b"same content");
    write_fixture(temp.path(), "third.txt", b"same content");
    let size = fs::metadata(&original).expect("metadata").len();
    let paths = ["original.txt", "copy.txt", "third.txt"];
    let result = fixture_result("scan-1", temp.path(), &paths);
    let group = fixture_group("group-1", temp.path(), &paths);
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let plan = plan_for(&result, &report, &[target_for(&group, "copy.txt")]);
    let cleanup = execute_cleanup(
        &plan,
        &FakeBackend::new(),
        &CancellationToken::new(),
        |_| {},
    );

    let update = build_cleanup_cache_update(&result, &report, &cleanup);

    assert_eq!(update.scan_result.summary.file_count, 2);
    assert_eq!(update.scan_result.summary.total_bytes, size * 2);
    assert_eq!(update.duplicate_report.total_group_count, 1);
    assert_eq!(update.duplicate_report.total_reclaimable_bytes, size);
    let remaining = &update.duplicate_report.groups[0];
    assert_eq!(remaining.file_count, 2);
    assert_eq!(remaining.physical_file_count, 2);
    assert_eq!(remaining.files.len(), 2);
    assert_eq!(remaining.reclaimable_bytes, size);
    assert!(
        remaining
            .files
            .iter()
            .all(|file| file.relative_path != "copy.txt")
    );
}

#[test]
fn truncated_group_cache_update_never_overstates_remaining_duplicates() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    write_fixture(temp.path(), "a.txt", b"same content");
    write_fixture(temp.path(), "b.txt", b"same content");
    write_fixture(temp.path(), "c.txt", b"same content");
    let result = fixture_result("scan-1", temp.path(), &["a.txt", "b.txt", "c.txt"]);
    let mut group = fixture_group("group-1", temp.path(), &["a.txt", "b.txt", "c.txt"]);
    group.file_count = 150;
    group.physical_file_count = 150;
    group.reclaimable_bytes = group.size_bytes * 149;
    group.files_truncated = true;
    let report = fixture_report(&result.scan_id, vec![group.clone()]);
    let cleanup = trashed_report("cleanup-1", "scan-1", &["a.txt"]);

    let update = build_cleanup_cache_update(&result, &report, &cleanup);

    let remaining = &update.duplicate_report.groups[0];
    assert_eq!(remaining.file_count, 149);
    assert!(remaining.files_truncated);
    assert_eq!(remaining.files.len(), 2);
    assert_eq!(remaining.physical_file_count, 2);
    assert_eq!(remaining.reclaimable_bytes, group.size_bytes);
    assert_eq!(
        update.duplicate_report.total_reclaimable_bytes,
        group.size_bytes
    );
}

#[test]
fn cache_update_without_trashed_files_leaves_reports_unchanged() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    write_fixture(temp.path(), "a.txt", b"same content");
    write_fixture(temp.path(), "b.txt", b"same content");
    let result = fixture_result("scan-1", temp.path(), &["a.txt", "b.txt"]);
    let group = fixture_group("group-1", temp.path(), &["a.txt", "b.txt"]);
    let report = fixture_report(&result.scan_id, vec![group]);
    let mut cleanup = trashed_report("cleanup-1", "scan-1", &[]);
    cleanup.outcomes.push(CleanupOutcome {
        group_hash: "group-1".into(),
        relative_path: "a.txt".into(),
        name: "a.txt".into(),
        size_bytes: 8,
        status: CleanupOutcomeStatus::Failed,
        reason: Some(CleanupFailureReason::Missing),
        message: Some("missing".into()),
        space_reclaimable_bytes: 0,
    });

    let update = build_cleanup_cache_update(&result, &report, &cleanup);

    assert_eq!(update.scan_result, result);
    assert_eq!(update.duplicate_report, report);
}
