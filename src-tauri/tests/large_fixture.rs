use disksage_lib::analyzer::analyze_entries;
use disksage_lib::duplicate::{DuplicateOptions, detect_duplicates};
use disksage_lib::models::ScanStatus;
use disksage_lib::scanner::{CancellationToken, ScanOptions, scan_directory};
use std::fs;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

const DIRECTORY_COUNT: usize = 100;
const FILES_PER_DIRECTORY: usize = 100;
const FILE_BYTES: usize = 1024;
const TOTAL_FILES: usize = DIRECTORY_COUNT * FILES_PER_DIRECTORY;

fn create_large_fixture(root: &std::path::Path) {
    for directory in 0..DIRECTORY_COUNT {
        let directory_path = root.join(format!("dir-{directory:03}"));
        fs::create_dir_all(&directory_path).expect("fixture directory should be created");

        for index in 0..FILES_PER_DIRECTORY {
            let payload = if index < 2 {
                format!("duplicate-{directory:03}").into_bytes()
            } else {
                let content_id = directory * FILES_PER_DIRECTORY + index;
                let mut bytes = vec![0_u8; FILE_BYTES];
                bytes[..8].copy_from_slice(&(content_id as u64).to_le_bytes());
                bytes
            };

            fs::write(directory_path.join(format!("file-{index:03}.bin")), payload)
                .expect("fixture file should be written");
        }
    }
}

#[test]
#[ignore = "large fixture performance probe; run with --ignored --nocapture"]
fn large_fixture_scan_analysis_duplicates_and_cancellation() {
    let temp = tempfile::tempdir().expect("temp directory should be created");
    let fixture_started = Instant::now();
    create_large_fixture(temp.path());
    println!(
        "fixture: {TOTAL_FILES} files in {DIRECTORY_COUNT} directories created in {} ms",
        fixture_started.elapsed().as_millis()
    );

    let progress_events = Arc::new(AtomicUsize::new(0));
    let callback_events = Arc::clone(&progress_events);
    let scan_started = Instant::now();
    let scan = scan_directory(
        "large-fixture",
        temp.path(),
        Arc::new(CancellationToken::new()),
        &ScanOptions {
            worker_count: 4,
            progress_interval: std::time::Duration::from_millis(100),
        },
        move |_| {
            callback_events.fetch_add(1, Ordering::Relaxed);
        },
    )
    .expect("large fixture scan should succeed");
    let scan_elapsed = scan_started.elapsed();
    assert_eq!(scan.summary.status, ScanStatus::Completed);
    assert_eq!(scan.summary.file_count, TOTAL_FILES as u64);
    assert_eq!(scan.summary.directory_count, (DIRECTORY_COUNT + 1) as u64);
    assert_eq!(scan.summary.issue_count, 0);
    println!(
        "scan: {} ms, {} progress callbacks, {} entries",
        scan_elapsed.as_millis(),
        progress_events.load(Ordering::Relaxed),
        scan.entries.len()
    );

    let analysis_started = Instant::now();
    let analysis = analyze_entries(&scan.entries);
    assert_eq!(analysis.file_count, TOTAL_FILES as u64);
    assert_eq!(analysis.directory_count, (DIRECTORY_COUNT + 1) as u64);
    assert_eq!(analysis.largest_files.len(), 100);
    assert_eq!(analysis.largest_directories.len(), 50);
    println!(
        "analysis: {} ms, top extensions {}, largest files {}, largest directories {}",
        analysis_started.elapsed().as_millis(),
        analysis.top_extensions.len(),
        analysis.largest_files.len(),
        analysis.largest_directories.len()
    );

    let duplicate_started = Instant::now();
    let report = detect_duplicates(
        &scan.scan_id,
        temp.path(),
        &scan.entries,
        scan.summary.status,
        &CancellationToken::new(),
        &DuplicateOptions::default(),
        |_| {},
    )
    .expect("large fixture duplicate detection should succeed");
    assert_eq!(report.total_group_count, DIRECTORY_COUNT as u64);
    assert_eq!(report.groups.len(), 100);
    assert!(!report.groups_truncated);
    println!(
        "duplicates: {} ms, groups {} shown of {}, hashed files {}, issues {}",
        duplicate_started.elapsed().as_millis(),
        report.groups.len(),
        report.total_group_count,
        report.hashed_file_count,
        report.total_issue_count
    );

    let cancel_token = Arc::new(CancellationToken::new());
    let cancel_from_progress = Arc::clone(&cancel_token);
    let cancel_started = Instant::now();
    let cancelled = scan_directory(
        "large-fixture-cancel",
        temp.path(),
        cancel_token,
        &ScanOptions {
            worker_count: 4,
            progress_interval: std::time::Duration::ZERO,
        },
        move |progress| {
            if progress.files_scanned >= 100 {
                cancel_from_progress.cancel();
            }
        },
    )
    .expect("cancelled fixture scan should return a result");
    let cancel_elapsed = cancel_started.elapsed();
    assert_eq!(cancelled.summary.status, ScanStatus::Cancelled);
    assert!(cancelled.summary.file_count < TOTAL_FILES as u64);
    println!(
        "cancellation: {} ms, stopped after {} files",
        cancel_elapsed.as_millis(),
        cancelled.summary.file_count
    );
}
