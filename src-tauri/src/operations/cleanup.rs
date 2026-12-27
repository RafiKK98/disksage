use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs::{self, File, Metadata};
use std::io::ErrorKind;
use std::panic::{self, AssertUnwindSafe};
use std::path::{Component, Path, PathBuf};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use crate::analyzer::analyze_entries;
use crate::duplicate::{hard_link_count, join_relative_path, physical_identity};
use crate::models::{
    CleanupFailureReason, CleanupOutcome, CleanupOutcomeStatus, CleanupProgress, CleanupReport,
    CleanupStatus, CleanupTarget, DuplicateFile, DuplicateGroup, DuplicateReport, FileIdentity,
    ScanEntryKind, ScanResult, StorageAnalysis,
};
use crate::operations::trash::{TrashBackend, TrashErrorKind};
use crate::scanner::{CancellationToken, validate_root};

pub const MAX_CLEANUP_TARGETS: usize = 500;

#[derive(Debug, Clone)]
pub struct CleanupPlan {
    pub cleanup_id: String,
    pub scan_id: String,
    pub root: PathBuf,
    groups: Vec<PlannedGroup>,
    pub targets: Vec<PlannedTarget>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct GroupKey {
    hash: String,
    size_bytes: u64,
}

#[derive(Debug, Clone)]
struct PlannedGroup {
    key: GroupKey,
    keeper_candidates: Vec<FileBaseline>,
}

#[derive(Debug, Clone)]
pub struct PlannedTarget {
    pub group_hash: String,
    pub name: String,
    pub baseline: FileBaseline,
}

#[derive(Debug, Clone)]
pub struct FileBaseline {
    pub relative_path: String,
    pub size_bytes: u64,
    pub modified_at_ms: Option<i64>,
    pub(crate) physical_id: Option<FileIdentity>,
}

impl FileBaseline {
    fn from_duplicate(file: &DuplicateFile) -> Self {
        Self {
            relative_path: file.relative_path.clone(),
            size_bytes: file.size_bytes,
            modified_at_ms: file.modified_at_ms,
            physical_id: file.physical_id,
        }
    }
}

impl CleanupPlan {
    pub fn target_lock_keys(&self) -> Vec<String> {
        self.targets
            .iter()
            .map(|target| cleanup_lock_key(&self.root, &target.baseline.relative_path))
            .collect()
    }
}

pub fn build_cleanup_plan(
    cleanup_id: String,
    scan_id: &str,
    result: &ScanResult,
    report: &DuplicateReport,
    targets: &[CleanupTarget],
) -> Result<CleanupPlan, String> {
    if report.scan_id != scan_id {
        return Err("The duplicate results do not match this scan.".into());
    }

    if report.status != crate::models::DuplicateStatus::Completed {
        return Err("Cleanup requires completed duplicate results.".into());
    }

    if targets.is_empty() {
        return Err("Select at least one file to move to the trash.".into());
    }

    if targets.len() > MAX_CLEANUP_TARGETS {
        return Err(format!(
            "A cleanup can include at most {MAX_CLEANUP_TARGETS} files."
        ));
    }

    let root = validate_root(Path::new(&result.summary.root)).map_err(|error| {
        format!("The scanned folder is no longer available for cleanup: {error}")
    })?;

    let mut seen_paths = HashSet::new();
    let mut selected_by_group: HashMap<GroupKey, HashSet<String>> = HashMap::new();
    let mut planned_targets = Vec::with_capacity(targets.len());

    for target in targets {
        if target.relative_path.trim().is_empty() {
            return Err("A cleanup target has an invalid relative path.".into());
        }
        if join_relative_path(&root, &target.relative_path).is_none() {
            return Err(format!(
                "The path \"{}\" is not a safe relative path inside the scanned folder.",
                target.relative_path
            ));
        }
        if !seen_paths.insert(target.relative_path.clone()) {
            return Err(format!(
                "The path \"{}\" was selected more than once.",
                target.relative_path
            ));
        }

        let matching_groups = report
            .groups
            .iter()
            .filter(|group| {
                group.hash == target.group_hash && group.size_bytes == target.size_bytes
            })
            .collect::<Vec<_>>();
        let [group] = matching_groups.as_slice() else {
            return Err(
                "A selected file is no longer part of the current duplicate results.".into(),
            );
        };
        let Some(file) = group
            .files
            .iter()
            .find(|file| file.relative_path == target.relative_path)
        else {
            return Err(format!(
                "The file \"{}\" is no longer part of its duplicate group.",
                target.relative_path
            ));
        };

        let key = GroupKey {
            hash: group.hash.clone(),
            size_bytes: group.size_bytes,
        };
        selected_by_group
            .entry(key)
            .or_default()
            .insert(file.relative_path.clone());

        planned_targets.push(PlannedTarget {
            group_hash: group.hash.clone(),
            name: file.name.clone(),
            baseline: FileBaseline::from_duplicate(file),
        });
    }

    let mut planned_groups = Vec::with_capacity(selected_by_group.len());
    for (key, selected_paths) in &selected_by_group {
        let group = report
            .groups
            .iter()
            .find(|group| group.hash == key.hash && group.size_bytes == key.size_bytes)
            .ok_or_else(|| "A duplicate group disappeared while planning cleanup.".to_string())?;
        let keeper_candidates = group
            .files
            .iter()
            .filter(|file| !selected_paths.contains(&file.relative_path))
            .map(FileBaseline::from_duplicate)
            .collect::<Vec<_>>();

        if keeper_candidates.is_empty() {
            return Err(format!(
                "Cleanup must keep at least one file in the duplicate group containing \"{}\".",
                group
                    .files
                    .iter()
                    .find(|file| selected_paths.contains(&file.relative_path))
                    .map(|file| file.relative_path.as_str())
                    .unwrap_or(group.hash.as_str())
            ));
        }

        planned_groups.push(PlannedGroup {
            key: key.clone(),
            keeper_candidates,
        });
    }

    Ok(CleanupPlan {
        cleanup_id,
        scan_id: scan_id.to_string(),
        root,
        groups: planned_groups,
        targets: planned_targets,
    })
}

pub fn cleanup_lock_key(root: &Path, relative_path: &str) -> String {
    let path = join_relative_path(root, relative_path).unwrap_or_else(|| root.join(relative_path));
    let normalized = path.to_string_lossy().replace('\\', "/");
    if cfg!(windows) {
        normalized.to_lowercase()
    } else {
        normalized
    }
}

pub fn execute_cleanup<B, F>(
    plan: &CleanupPlan,
    backend: &B,
    cancellation: &CancellationToken,
    mut on_progress: F,
) -> CleanupReport
where
    B: TrashBackend + ?Sized,
    F: FnMut(CleanupProgress),
{
    let started = Instant::now();
    let started_at_ms = now_ms();
    let total_targets = plan.targets.len() as u64;
    let selected_bytes = plan
        .targets
        .iter()
        .map(|target| target.baseline.size_bytes)
        .sum::<u64>();

    let groups = plan
        .groups
        .iter()
        .map(|group| (group.key.clone(), group))
        .collect::<HashMap<_, _>>();

    let mut progress = CleanupProgress {
        processed_targets: 0,
        total_targets,
        trashed_targets: 0,
        failed_targets: 0,
        cancelled_targets: 0,
        current_path: None,
        elapsed_ms: 0,
    };
    let mut outcomes = Vec::with_capacity(plan.targets.len());
    let mut trash_records: Vec<TrashRecord> = Vec::new();
    let mut cancellation_requested = false;

    for target in &plan.targets {
        if cancellation.is_cancelled() {
            cancellation_requested = true;
        }

        if cancellation_requested {
            outcomes.push(cancelled_outcome(target));
            progress.processed_targets += 1;
            progress.cancelled_targets += 1;
            continue;
        }

        progress.current_path = Some(target.baseline.relative_path.clone());
        progress.elapsed_ms = elapsed_ms(started);
        on_progress(progress.clone());

        let group_key = GroupKey {
            hash: target.group_hash.clone(),
            size_bytes: target.baseline.size_bytes,
        };
        let outcome = match groups.get(&group_key) {
            None => failed_outcome(
                target,
                CleanupFailureReason::KeeperUnavailable,
                "The duplicate group is no longer available; no file was moved.",
            ),
            Some(group) => execute_target(
                plan,
                group,
                target,
                backend,
                &mut trash_records,
                outcomes.len(),
            ),
        };
        let status = outcome.status;
        outcomes.push(outcome);

        progress.processed_targets += 1;
        match status {
            CleanupOutcomeStatus::Trashed => progress.trashed_targets += 1,
            CleanupOutcomeStatus::Failed => progress.failed_targets += 1,
            CleanupOutcomeStatus::Cancelled => progress.cancelled_targets += 1,
        }
        progress.current_path = None;
        progress.elapsed_ms = elapsed_ms(started);
        on_progress(progress.clone());
    }

    assign_reclaimable_space(&mut outcomes, &trash_records);

    let trashed_count = progress.trashed_targets;
    let failed_count = progress.failed_targets;
    let cancelled_count = progress.cancelled_targets;
    let reclaimable_bytes = outcomes
        .iter()
        .map(|outcome| outcome.space_reclaimable_bytes)
        .sum::<u64>();
    let status = if cancelled_count > 0 {
        CleanupStatus::Cancelled
    } else if failed_count == 0 {
        CleanupStatus::Completed
    } else if trashed_count > 0 {
        CleanupStatus::Partial
    } else {
        CleanupStatus::Failed
    };
    let finished_at_ms = now_ms();

    CleanupReport {
        cleanup_id: plan.cleanup_id.clone(),
        scan_id: plan.scan_id.clone(),
        status,
        started_at_ms,
        finished_at_ms,
        duration_ms: elapsed_ms(started),
        total_targets,
        trashed_count,
        failed_count,
        cancelled_count,
        selected_bytes,
        reclaimable_bytes,
        outcomes,
    }
}

struct TrashRecord {
    outcome_index: usize,
    identity: FileIdentity,
    link_count: u64,
    size_bytes: u64,
}

fn execute_target<B: TrashBackend + ?Sized>(
    plan: &CleanupPlan,
    group: &PlannedGroup,
    target: &PlannedTarget,
    backend: &B,
    trash_records: &mut Vec<TrashRecord>,
    outcome_index: usize,
) -> CleanupOutcome {
    if let Err(failure) = ensure_keeper(plan, group) {
        return failed_outcome(target, failure.reason, &failure.message);
    }

    let snapshot = match inspect_file(&plan.root, &target.baseline) {
        Ok(snapshot) => snapshot,
        Err(failure) => return failed_outcome(target, failure.reason, &failure.message),
    };

    let trash_result = panic::catch_unwind(AssertUnwindSafe(|| {
        backend.move_to_trash(&snapshot.canonical_path)
    }));
    match trash_result {
        Ok(Ok(())) => match path_still_exists(&snapshot.canonical_path) {
            Ok(false) => {
                trash_records.push(TrashRecord {
                    outcome_index,
                    identity: snapshot.identity,
                    link_count: snapshot.link_count,
                    size_bytes: target.baseline.size_bytes,
                });
                trashed_outcome(target)
            }
            Ok(true) => failed_outcome(
                target,
                CleanupFailureReason::TrashFailed,
                "The file is still present after the trash operation.",
            ),
            Err(error) => failed_outcome(
                target,
                CleanupFailureReason::TrashFailed,
                &format!(
                    "The system trash reported success, but DiskSage could not verify that the file was removed: {error}"
                ),
            ),
        },
        Ok(Err(error)) => {
            let (reason, message) = match error.kind {
                TrashErrorKind::Unavailable => (
                    CleanupFailureReason::TrashUnavailable,
                    format!(
                        "Safe system trash is not available for this file. {}",
                        error.message
                    ),
                ),
                TrashErrorKind::PermissionDenied => (
                    CleanupFailureReason::PermissionDenied,
                    "Permission was denied while moving this file to the trash.".into(),
                ),
                TrashErrorKind::Missing => (
                    CleanupFailureReason::Missing,
                    "The file disappeared before it could be moved to the trash.".into(),
                ),
                TrashErrorKind::Failed => (CleanupFailureReason::TrashFailed, error.message),
            };
            failed_outcome(target, reason, &message)
        }
        Err(_) => failed_outcome(
            target,
            CleanupFailureReason::TrashFailed,
            "The system trash operation stopped unexpectedly.",
        ),
    }
}

fn assign_reclaimable_space(outcomes: &mut [CleanupOutcome], records: &[TrashRecord]) {
    let mut by_identity: HashMap<FileIdentity, Vec<&TrashRecord>> = HashMap::new();
    for record in records {
        by_identity.entry(record.identity).or_default().push(record);
    }

    for (_identity, mut records) in by_identity {
        let Some(observed_links) = records
            .iter()
            .map(|record| record.link_count)
            .max()
            .filter(|count| *count > 0)
        else {
            continue;
        };
        if (records.len() as u64) < observed_links {
            continue;
        }
        records.sort_by(|left, right| {
            outcomes[left.outcome_index]
                .relative_path
                .cmp(&outcomes[right.outcome_index].relative_path)
        });
        if let Some(last) = records.last() {
            let size = outcomes[last.outcome_index].size_bytes;
            if size == last.size_bytes {
                outcomes[last.outcome_index].space_reclaimable_bytes = size;
            }
        }
    }
}

#[derive(Debug)]
struct InspectedFile {
    canonical_path: PathBuf,
    identity: FileIdentity,
    link_count: u64,
}

#[derive(Debug)]
struct CleanupFailure {
    reason: CleanupFailureReason,
    message: String,
}

impl CleanupFailure {
    fn new(reason: CleanupFailureReason, message: impl Into<String>) -> Self {
        Self {
            reason,
            message: message.into(),
        }
    }
}

fn ensure_keeper(plan: &CleanupPlan, group: &PlannedGroup) -> Result<(), CleanupFailure> {
    for candidate in &group.keeper_candidates {
        if inspect_file(&plan.root, candidate).is_ok() {
            return Ok(());
        }
    }

    Err(CleanupFailure::new(
        CleanupFailureReason::KeeperUnavailable,
        "No unchanged retained copy remains in this duplicate group, so no files were moved.",
    ))
}

fn inspect_file(root: &Path, baseline: &FileBaseline) -> Result<InspectedFile, CleanupFailure> {
    let raw_path = join_relative_path(root, &baseline.relative_path).ok_or_else(|| {
        CleanupFailure::new(
            CleanupFailureReason::InvalidPath,
            "The selected path is not a safe relative path inside the scanned folder.",
        )
    })?;

    let mut current = root.to_path_buf();
    let relative = Path::new(&baseline.relative_path);
    let mut components = relative.components().peekable();
    let mut component_count = 0usize;
    while let Some(component) = components.next() {
        let Component::Normal(part) = component else {
            return Err(CleanupFailure::new(
                CleanupFailureReason::InvalidPath,
                "The selected path is not a normalized relative path inside the scanned folder.",
            ));
        };
        component_count += 1;
        current.push(part);
        let metadata = match fs::symlink_metadata(&current) {
            Ok(metadata) => metadata,
            Err(error) => return Err(classify_io_failure(&error, "inspect the selected path")),
        };
        if is_link_or_reparse(&metadata) {
            return Err(CleanupFailure::new(
                CleanupFailureReason::UnsupportedEntry,
                "Cleanup does not support symbolic links, junctions, or reparse points.",
            ));
        }
        if components.peek().is_some() && !metadata.is_dir() {
            return Err(CleanupFailure::new(
                CleanupFailureReason::UnsupportedEntry,
                "A parent path component is not a regular directory.",
            ));
        }
    }
    if component_count == 0 {
        return Err(CleanupFailure::new(
            CleanupFailureReason::InvalidPath,
            "The selected path is empty.",
        ));
    }

    let canonical_path = match fs::canonicalize(&raw_path) {
        Ok(path) => path,
        Err(error) => return Err(classify_io_failure(&error, "resolve the selected file")),
    };
    if !canonical_path.starts_with(root) {
        return Err(CleanupFailure::new(
            CleanupFailureReason::OutsideRoot,
            "The selected path resolves outside the scanned folder.",
        ));
    }

    let file = match File::open(&canonical_path) {
        Ok(file) => file,
        Err(error) => return Err(classify_io_failure(&error, "open the selected file")),
    };
    let metadata = match file.metadata() {
        Ok(metadata) => metadata,
        Err(error) => return Err(classify_io_failure(&error, "read the selected file")),
    };
    validate_opened_file(
        &metadata,
        baseline,
        "The selected file can no longer be cleaned up",
    )?;

    let identity = physical_identity(&file, &metadata).ok_or_else(|| {
        CleanupFailure::new(
            CleanupFailureReason::UnsupportedEntry,
            "The filesystem does not provide a stable identity for this file.",
        )
    })?;
    ensure_baseline_identity(baseline, identity)?;

    let path_metadata = match fs::symlink_metadata(&raw_path) {
        Ok(metadata) => metadata,
        Err(error) => return Err(classify_io_failure(&error, "recheck the selected path")),
    };
    if is_link_or_reparse(&path_metadata) {
        return Err(CleanupFailure::new(
            CleanupFailureReason::Changed,
            "The selected path was replaced with a link or reparse point.",
        ));
    }
    validate_opened_file(
        &path_metadata,
        baseline,
        "The selected path changed after duplicate detection",
    )?;
    let path_file = match File::open(&raw_path) {
        Ok(file) => file,
        Err(error) => return Err(classify_io_failure(&error, "reopen the selected file")),
    };
    let path_identity = physical_identity(&path_file, &path_metadata).ok_or_else(|| {
        CleanupFailure::new(
            CleanupFailureReason::UnsupportedEntry,
            "The filesystem does not provide a stable identity for this file.",
        )
    })?;
    if path_identity != identity {
        return Err(CleanupFailure::new(
            CleanupFailureReason::Changed,
            "The selected file was replaced while it was being verified.",
        ));
    }
    let link_count = hard_link_count(&path_file, &path_metadata).ok_or_else(|| {
        CleanupFailure::new(
            CleanupFailureReason::UnsupportedEntry,
            "The filesystem does not report the link count for this file.",
        )
    })?;

    Ok(InspectedFile {
        canonical_path,
        identity,
        link_count,
    })
}

fn validate_opened_file(
    metadata: &Metadata,
    baseline: &FileBaseline,
    prefix: &str,
) -> Result<(), CleanupFailure> {
    if metadata.is_dir() {
        return Err(CleanupFailure::new(
            CleanupFailureReason::UnsupportedEntry,
            "Cleanup only supports regular files and does not remove folders.",
        ));
    }
    if is_link_or_reparse(metadata) || !metadata.is_file() {
        return Err(CleanupFailure::new(
            CleanupFailureReason::UnsupportedEntry,
            "Cleanup only supports regular files and does not follow links or reparse points.",
        ));
    }
    if metadata.len() != baseline.size_bytes {
        return Err(CleanupFailure::new(
            CleanupFailureReason::Changed,
            format!("{prefix}: the file size changed after duplicate detection."),
        ));
    }
    if let Some(expected_modified_at_ms) = baseline.modified_at_ms {
        let current_modified_at_ms = metadata.modified().ok().and_then(system_time_to_ms);
        if current_modified_at_ms != Some(expected_modified_at_ms) {
            return Err(CleanupFailure::new(
                CleanupFailureReason::Changed,
                format!("{prefix}: the modification time changed after duplicate detection."),
            ));
        }
    }
    Ok(())
}

fn ensure_baseline_identity(
    baseline: &FileBaseline,
    actual: FileIdentity,
) -> Result<(), CleanupFailure> {
    let Some(expected) = baseline.physical_id else {
        return Err(CleanupFailure::new(
            CleanupFailureReason::UnsupportedEntry,
            "The file identity was not captured during duplicate detection, so cleanup cannot verify it.",
        ));
    };
    if actual != expected {
        return Err(CleanupFailure::new(
            CleanupFailureReason::Changed,
            "The file was replaced after duplicate detection.",
        ));
    }
    Ok(())
}

fn is_link_or_reparse(metadata: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        metadata.file_type().is_symlink()
            || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn classify_io_failure(error: &std::io::Error, action: &str) -> CleanupFailure {
    match error.kind() {
        ErrorKind::NotFound => CleanupFailure::new(
            CleanupFailureReason::Missing,
            format!("Could not {action}: the file no longer exists."),
        ),
        ErrorKind::PermissionDenied => CleanupFailure::new(
            CleanupFailureReason::PermissionDenied,
            format!("Could not {action}: permission was denied."),
        ),
        _ => CleanupFailure::new(
            CleanupFailureReason::IoError,
            format!("Could not {action}: {error}"),
        ),
    }
}

fn path_still_exists(path: &Path) -> std::io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

pub fn failed_cleanup_report(plan: &CleanupPlan, message: &str) -> CleanupReport {
    let finished_at_ms = now_ms();
    let outcomes = plan
        .targets
        .iter()
        .map(|target| failed_outcome(target, CleanupFailureReason::IoError, message))
        .collect::<Vec<_>>();
    let started_at_ms = finished_at_ms;
    CleanupReport {
        cleanup_id: plan.cleanup_id.clone(),
        scan_id: plan.scan_id.clone(),
        status: CleanupStatus::Failed,
        started_at_ms,
        finished_at_ms,
        duration_ms: 0,
        total_targets: plan.targets.len() as u64,
        trashed_count: 0,
        failed_count: plan.targets.len() as u64,
        cancelled_count: 0,
        selected_bytes: plan
            .targets
            .iter()
            .map(|target| target.baseline.size_bytes)
            .sum(),
        reclaimable_bytes: 0,
        outcomes,
    }
}

fn trashed_outcome(target: &PlannedTarget) -> CleanupOutcome {
    CleanupOutcome {
        group_hash: target.group_hash.clone(),
        relative_path: target.baseline.relative_path.clone(),
        name: target.name.clone(),
        size_bytes: target.baseline.size_bytes,
        status: CleanupOutcomeStatus::Trashed,
        reason: None,
        message: None,
        space_reclaimable_bytes: 0,
    }
}

fn cancelled_outcome(target: &PlannedTarget) -> CleanupOutcome {
    CleanupOutcome {
        group_hash: target.group_hash.clone(),
        relative_path: target.baseline.relative_path.clone(),
        name: target.name.clone(),
        size_bytes: target.baseline.size_bytes,
        status: CleanupOutcomeStatus::Cancelled,
        reason: Some(CleanupFailureReason::Cancelled),
        message: Some("Cleanup was cancelled before this file was moved.".into()),
        space_reclaimable_bytes: 0,
    }
}

fn failed_outcome(
    target: &PlannedTarget,
    reason: CleanupFailureReason,
    message: &str,
) -> CleanupOutcome {
    CleanupOutcome {
        group_hash: target.group_hash.clone(),
        relative_path: target.baseline.relative_path.clone(),
        name: target.name.clone(),
        size_bytes: target.baseline.size_bytes,
        status: CleanupOutcomeStatus::Failed,
        reason: Some(reason),
        message: Some(message.to_string()),
        space_reclaimable_bytes: 0,
    }
}

fn elapsed_ms(started: Instant) -> u64 {
    u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX)
}

fn now_ms() -> i64 {
    system_time_to_ms(SystemTime::now()).unwrap_or(0)
}

fn system_time_to_ms(time: SystemTime) -> Option<i64> {
    let millis = time.duration_since(UNIX_EPOCH).ok()?.as_millis();
    i64::try_from(millis).ok()
}

#[derive(Debug, Clone)]
pub struct CleanupCacheUpdate {
    pub scan_result: ScanResult,
    pub analysis: StorageAnalysis,
    pub duplicate_report: DuplicateReport,
}

pub fn build_cleanup_cache_update(
    result: &ScanResult,
    report: &DuplicateReport,
    cleanup: &CleanupReport,
) -> CleanupCacheUpdate {
    let trashed_paths = cleanup
        .outcomes
        .iter()
        .filter(|outcome| outcome.status == CleanupOutcomeStatus::Trashed)
        .map(|outcome| outcome.relative_path.as_str())
        .collect::<HashSet<_>>();

    if trashed_paths.is_empty() {
        return CleanupCacheUpdate {
            scan_result: result.clone(),
            analysis: analyze_entries(&result.entries),
            duplicate_report: report.clone(),
        };
    }

    let mut scan_result = result.clone();
    scan_result.entries.retain(|entry| {
        !(entry.kind == ScanEntryKind::File && trashed_paths.contains(entry.relative_path.as_str()))
    });
    let file_count = scan_result
        .entries
        .iter()
        .filter(|entry| entry.kind == ScanEntryKind::File)
        .count() as u64;
    let total_bytes = scan_result
        .entries
        .iter()
        .filter(|entry| entry.kind == ScanEntryKind::File)
        .map(|entry| entry.size_bytes)
        .sum::<u64>();
    scan_result.summary.file_count = file_count;
    scan_result.summary.total_bytes = total_bytes;
    let analysis = analyze_entries(&scan_result.entries);
    let duplicate_report = update_duplicate_report(report, &trashed_paths);

    CleanupCacheUpdate {
        scan_result,
        analysis,
        duplicate_report,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
enum PhysicalFileKey {
    Known(FileIdentity),
    Path(String),
}

fn physical_file_key(file: &DuplicateFile) -> PhysicalFileKey {
    match file.physical_id {
        Some(identity) => PhysicalFileKey::Known(identity),
        None => PhysicalFileKey::Path(file.relative_path.clone()),
    }
}

fn update_duplicate_report(
    report: &DuplicateReport,
    trashed_paths: &HashSet<&str>,
) -> DuplicateReport {
    let mut updated = report.clone();
    let mut groups = Vec::with_capacity(report.groups.len());
    let mut total_reclaimable_bytes = report.total_reclaimable_bytes;
    let mut total_group_count = report.total_group_count;

    for group in &report.groups {
        let affected = group
            .files
            .iter()
            .any(|file| trashed_paths.contains(file.relative_path.as_str()));
        if !affected {
            groups.push(group.clone());
            continue;
        }

        let updated_group = update_duplicate_group(group, trashed_paths);
        total_reclaimable_bytes = total_reclaimable_bytes.saturating_sub(group.reclaimable_bytes);
        match updated_group {
            Some(group) => {
                total_reclaimable_bytes =
                    total_reclaimable_bytes.saturating_add(group.reclaimable_bytes);
                groups.push(group);
            }
            None => {
                total_group_count = total_group_count.saturating_sub(1);
            }
        }
    }

    updated.groups = groups;
    updated.total_group_count = total_group_count;
    updated.total_reclaimable_bytes = total_reclaimable_bytes;
    updated
}

fn update_duplicate_group(
    group: &DuplicateGroup,
    trashed_paths: &HashSet<&str>,
) -> Option<DuplicateGroup> {
    let mut remaining_files = group
        .files
        .iter()
        .filter(|file| !trashed_paths.contains(file.relative_path.as_str()))
        .cloned()
        .collect::<Vec<_>>();
    let removed_count = group.files.len() - remaining_files.len();
    if removed_count == 0 {
        return Some(group.clone());
    }

    let remaining_total = group.file_count.saturating_sub(removed_count as u64);
    if remaining_total < 2 {
        return None;
    }

    if group.files_truncated {
        return update_truncated_group(group, remaining_files, remaining_total);
    }

    if remaining_files.len() < 2 {
        return None;
    }

    let physical_keys = remaining_files
        .iter()
        .map(physical_file_key)
        .collect::<BTreeSet<_>>();
    if physical_keys.len() < 2 {
        return None;
    }

    let physical_groups = physical_keys
        .iter()
        .enumerate()
        .map(|(index, key)| (key.clone(), u32::try_from(index).unwrap_or(u32::MAX)))
        .collect::<HashMap<_, _>>();
    let mut counts: HashMap<PhysicalFileKey, usize> = HashMap::new();
    for file in &remaining_files {
        *counts.entry(physical_file_key(file)).or_default() += 1;
    }
    for file in &mut remaining_files {
        let key = physical_file_key(file);
        file.physical_group = physical_groups.get(&key).copied().unwrap_or_default();
        file.hard_link = counts.get(&key).copied().unwrap_or(0) > 1;
    }

    let physical_file_count = physical_keys.len() as u64;
    let reclaimable_bytes = group
        .size_bytes
        .saturating_mul(physical_file_count.saturating_sub(1));

    let mut updated = group.clone();
    updated.files = remaining_files;
    updated.file_count = remaining_total;
    updated.physical_file_count = physical_file_count;
    updated.reclaimable_bytes = reclaimable_bytes;
    Some(updated)
}

fn update_truncated_group(
    group: &DuplicateGroup,
    mut remaining_files: Vec<DuplicateFile>,
    remaining_total: u64,
) -> Option<DuplicateGroup> {
    if remaining_files.is_empty() {
        return None;
    }

    let physical_keys = remaining_files
        .iter()
        .map(physical_file_key)
        .collect::<BTreeSet<_>>();
    if physical_keys.len() < 2 {
        return None;
    }
    let physical_groups = physical_keys
        .iter()
        .enumerate()
        .map(|(index, key)| (key.clone(), u32::try_from(index).unwrap_or(u32::MAX)))
        .collect::<HashMap<_, _>>();
    let mut counts: HashMap<PhysicalFileKey, usize> = HashMap::new();
    for file in &remaining_files {
        *counts.entry(physical_file_key(file)).or_default() += 1;
    }
    for file in &mut remaining_files {
        let key = physical_file_key(file);
        file.physical_group = physical_groups.get(&key).copied().unwrap_or_default();
        file.hard_link = counts.get(&key).copied().unwrap_or(0) > 1;
    }

    // Files hidden from the truncated report are unknown, so only visible
    // physical copies are counted. This can understate, but never overstate,
    // remaining duplicate space.
    let visible_physical_count = physical_keys.len() as u64;
    let physical_file_count = visible_physical_count.min(remaining_total);
    let reclaimable_bytes = group
        .size_bytes
        .saturating_mul(physical_file_count.saturating_sub(1));

    let mut updated = group.clone();
    updated.files = remaining_files;
    updated.file_count = remaining_total;
    updated.physical_file_count = physical_file_count;
    updated.reclaimable_bytes = reclaimable_bytes;
    Some(updated)
}

#[cfg(test)]
#[path = "cleanup_tests.rs"]
mod tests;
