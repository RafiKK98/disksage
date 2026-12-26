use super::*;
use crate::analyzer::analyze_entries;
use crate::models::{
    CleanupOutcome, CleanupOutcomeStatus, CleanupReport, CleanupStatus, CleanupTarget,
    DuplicateFile, DuplicateGroup, DuplicateReport, DuplicateStatus, ScanEntry, ScanEntryKind,
    ScanStatus, ScanSummary,
};
use std::fs;
use std::path::Path;

fn fixture_result(scan_id: &str, root: &Path) -> ScanResult {
    let files = [("a.txt", 4_u64), ("b.txt", 4_u64)];
    let entries = files
        .iter()
        .map(|(relative_path, size_bytes)| ScanEntry {
            relative_path: (*relative_path).into(),
            absolute_path: root.join(relative_path).to_string_lossy().into_owned(),
            name: (*relative_path).into(),
            kind: ScanEntryKind::File,
            extension: Some("txt".into()),
            size_bytes: *size_bytes,
            modified_at_ms: None,
            created_at_ms: None,
        })
        .collect::<Vec<_>>();
    ScanResult {
        scan_id: scan_id.into(),
        summary: ScanSummary {
            root: root.to_string_lossy().into_owned(),
            status: ScanStatus::Completed,
            file_count: entries.len() as u64,
            directory_count: 0,
            total_bytes: entries.iter().map(|entry| entry.size_bytes).sum(),
            issue_count: 0,
            error_count: 0,
            warning_count: 0,
            started_at_ms: 100,
            finished_at_ms: 120,
            duration_ms: 20,
        },
        entries,
        issues: Vec::new(),
        failure_message: None,
    }
}

fn duplicate_file(relative_path: &str) -> DuplicateFile {
    DuplicateFile {
        relative_path: relative_path.into(),
        name: relative_path.into(),
        size_bytes: 4,
        modified_at_ms: None,
        hard_link: false,
        physical_group: 0,
        physical_id: None,
    }
}

fn fixture_report(scan_id: &str) -> DuplicateReport {
    DuplicateReport {
        scan_id: scan_id.into(),
        scan_status: ScanStatus::Completed,
        status: DuplicateStatus::Completed,
        groups: vec![DuplicateGroup {
            hash: "group-1".into(),
            size_bytes: 4,
            file_count: 2,
            physical_file_count: 2,
            files: vec![duplicate_file("a.txt"), duplicate_file("b.txt")],
            reclaimable_bytes: 4,
            files_truncated: false,
        }],
        total_group_count: 1,
        total_reclaimable_bytes: 4,
        groups_truncated: false,
        candidate_file_count: 2,
        hashed_file_count: 2,
        hashed_bytes: 8,
        issues: Vec::new(),
        total_issue_count: 0,
        failure_message: None,
    }
}

fn target(relative_path: &str) -> CleanupTarget {
    CleanupTarget {
        group_hash: "group-1".into(),
        size_bytes: 4,
        relative_path: relative_path.into(),
    }
}

fn ready_registry(root: &Path) -> (ScanRegistry, String) {
    let registry = ScanRegistry::new();
    let (scan_id, _scan_token) = registry.create_session();
    let result = fixture_result(&scan_id, root);
    let analysis = analyze_entries(&result.entries);
    registry.complete_session(&scan_id, result, analysis);
    let (_result, duplicate_token) = registry
        .begin_duplicate_detection(&scan_id)
        .expect("completed scan should allow duplicate detection");
    assert!(registry.complete_duplicate_detection(
        &scan_id,
        &duplicate_token,
        fixture_report(&scan_id),
    ));
    (registry, scan_id)
}

fn trashed_copy_report(scan_id: &str) -> CleanupReport {
    CleanupReport {
        cleanup_id: "cleanup-test".into(),
        scan_id: scan_id.into(),
        status: CleanupStatus::Completed,
        started_at_ms: 100,
        finished_at_ms: 120,
        duration_ms: 20,
        total_targets: 1,
        trashed_count: 1,
        failed_count: 0,
        cancelled_count: 0,
        selected_bytes: 4,
        reclaimable_bytes: 4,
        outcomes: vec![CleanupOutcome {
            group_hash: "group-1".into(),
            relative_path: "b.txt".into(),
            name: "b.txt".into(),
            size_bytes: 4,
            status: CleanupOutcomeStatus::Trashed,
            reason: None,
            message: None,
            space_reclaimable_bytes: 4,
        }],
    }
}

fn failed_empty_report(scan_id: &str) -> CleanupReport {
    CleanupReport {
        cleanup_id: "cleanup-test".into(),
        scan_id: scan_id.into(),
        status: CleanupStatus::Failed,
        started_at_ms: 100,
        finished_at_ms: 120,
        duration_ms: 20,
        total_targets: 0,
        trashed_count: 0,
        failed_count: 0,
        cancelled_count: 0,
        selected_bytes: 0,
        reclaimable_bytes: 0,
        outcomes: Vec::new(),
    }
}

#[test]
fn cleanup_locks_targets_blocks_duplicate_detection_and_updates_caches() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    fs::write(temp.path().join("a.txt"), b"same").expect("fixture should be written");
    fs::write(temp.path().join("b.txt"), b"same").expect("fixture should be written");
    let (registry, scan_id) = ready_registry(temp.path());
    let (second_scan_id, _second_scan_token) = registry.create_session();
    let second_result = fixture_result(&second_scan_id, temp.path());
    let second_analysis = analyze_entries(&second_result.entries);
    registry.complete_session(&second_scan_id, second_result, second_analysis);
    let (_result, second_duplicate_token) = registry
        .begin_duplicate_detection(&second_scan_id)
        .expect("second completed scan should allow duplicate detection");
    assert!(registry.complete_duplicate_detection(
        &second_scan_id,
        &second_duplicate_token,
        fixture_report(&second_scan_id),
    ));

    let registration = registry
        .begin_cleanup(&scan_id, &[target("b.txt")])
        .expect("cleanup should start");
    assert!(registry.cleanup_in_progress(&scan_id));
    assert!(
        registry
            .begin_cleanup(&scan_id, &[target("b.txt")])
            .unwrap_err()
            .contains("already running")
    );
    assert_eq!(
        registry.begin_duplicate_detection(&scan_id).err(),
        Some(DuplicateStartError::CleanupInProgress)
    );
    assert!(
        registry
            .begin_cleanup(&second_scan_id, &[target("b.txt")])
            .unwrap_err()
            .contains("already being cleaned up")
    );

    let cleanup_id = registration.plan.cleanup_id.clone();
    let cleanup_report = trashed_copy_report(&scan_id);
    assert!(registry.complete_cleanup(&cleanup_id, cleanup_report.clone()));
    assert!(!registry.complete_cleanup(&cleanup_id, cleanup_report.clone()));
    assert!(!registry.cleanup_in_progress(&scan_id));
    assert_eq!(
        registry.get_cleanup_result(&cleanup_id),
        Some(cleanup_report)
    );
    assert!(!registry.cancel_cleanup(&cleanup_id));

    let scan_report = registry
        .get_report(&scan_id, 10)
        .expect("scan report should remain cached");
    assert_eq!(scan_report.summary.file_count, 1);
    assert_eq!(scan_report.summary.total_bytes, 4);
    assert_eq!(scan_report.analysis.file_count, 1);
    assert_eq!(scan_report.analysis.total_bytes, 4);
    let duplicate_report = registry
        .get_duplicate_report(&scan_id)
        .expect("duplicate report should remain cached");
    assert!(duplicate_report.groups.is_empty());
    assert_eq!(duplicate_report.total_group_count, 0);
    assert_eq!(duplicate_report.total_reclaimable_bytes, 0);
    assert!(
        registry
            .begin_cleanup(&scan_id, &[target("b.txt")])
            .unwrap_err()
            .contains("no longer part")
    );
    let (_restarted_result, restarted_token) = registry
        .begin_duplicate_detection(&scan_id)
        .expect("duplicate detection should restart after cleanup completes");
    registry.abort_duplicate_detection(&scan_id, &restarted_token);

    let second_report = registry
        .get_duplicate_report(&second_scan_id)
        .expect("second duplicate report should be unchanged");
    assert_eq!(second_report.total_group_count, 1);
    assert_eq!(second_report.total_reclaimable_bytes, 4);
    let second_registration = registry
        .begin_cleanup(&second_scan_id, &[target("b.txt")])
        .expect("target lock should be released after cleanup completes");
    assert!(!second_registration.cancellation.is_cancelled());
    registry.abort_cleanup(&second_registration.plan.cleanup_id);
    assert!(!registry.cleanup_in_progress(&second_scan_id));
}

#[test]
fn cleanup_start_is_rejected_while_duplicate_detection_runs() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let (registry, scan_id) = ready_registry(temp.path());
    let (_result, duplicate_token) = registry
        .begin_duplicate_detection(&scan_id)
        .expect("duplicate detection should start");

    let error = registry
        .begin_cleanup(&scan_id, &[target("b.txt")])
        .unwrap_err();

    assert!(error.contains("Duplicate detection is currently running"));
    registry.abort_duplicate_detection(&scan_id, &duplicate_token);
    assert!(
        registry
            .begin_cleanup(&scan_id, &[target("b.txt")])
            .unwrap_err()
            .contains("Run duplicate detection")
    );
}

#[test]
fn cancellation_is_observable_and_stale_completion_does_not_commit() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let (registry, scan_id) = ready_registry(temp.path());
    let registration = registry
        .begin_cleanup(&scan_id, &[target("b.txt")])
        .expect("cleanup should start");
    let cleanup_id = registration.plan.cleanup_id.clone();

    assert!(registry.cancel_cleanup(&cleanup_id));
    assert!(registration.cancellation.is_cancelled());
    registry.abort_cleanup(&cleanup_id);

    assert!(!registry.complete_cleanup(&cleanup_id, trashed_copy_report(&scan_id)));
    assert!(registry.get_cleanup_result(&cleanup_id).is_none());
    assert!(!registry.cancel_cleanup("unknown-cleanup"));
    let report = registry
        .get_report(&scan_id, 10)
        .expect("scan report should be unchanged");
    assert_eq!(report.summary.file_count, 2);
    assert_eq!(report.summary.total_bytes, 8);
    let duplicate_report = registry
        .get_duplicate_report(&scan_id)
        .expect("duplicate report should be unchanged");
    assert_eq!(duplicate_report.total_reclaimable_bytes, 4);
}

#[test]
fn evicting_a_scan_cancels_active_cleanup_but_preserves_finished_outcomes() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let (registry, scan_id) = ready_registry(temp.path());
    let registration = registry
        .begin_cleanup(&scan_id, &[target("b.txt")])
        .expect("cleanup should start");
    let cleanup_id = registration.plan.cleanup_id.clone();

    for _ in 0..MAX_COMPLETED_SESSIONS {
        let (other_id, _token) = registry.create_session();
        let result = fixture_result(&other_id, temp.path());
        let analysis = analyze_entries(&result.entries);
        registry.complete_session(&other_id, result, analysis);
    }

    assert!(registration.cancellation.is_cancelled());
    assert!(registry.get_report(&scan_id, 10).is_none());
    assert!(registry.get_duplicate_report(&scan_id).is_none());
    assert!(registry.complete_cleanup(&cleanup_id, trashed_copy_report(&scan_id)));
    assert!(registry.get_cleanup_result(&cleanup_id).is_some());
    assert!(!registry.cleanup_in_progress(&scan_id));
}

#[test]
fn completed_cleanup_results_are_bounded_oldest_first() {
    let temp = tempfile::tempdir().expect("temp directory should exist");
    let (registry, scan_id) = ready_registry(temp.path());
    let mut cleanup_ids = Vec::new();

    for _ in 0..=MAX_CLEANUP_RESULTS {
        let registration = registry
            .begin_cleanup(&scan_id, &[target("b.txt")])
            .expect("cleanup should start");
        let cleanup_id = registration.plan.cleanup_id.clone();
        assert!(registry.complete_cleanup(&cleanup_id, failed_empty_report(&scan_id)));
        cleanup_ids.push(cleanup_id);
    }

    assert!(registry.get_cleanup_result(&cleanup_ids[0]).is_none());
    for cleanup_id in &cleanup_ids[1..] {
        assert!(registry.get_cleanup_result(cleanup_id).is_some());
    }
}
