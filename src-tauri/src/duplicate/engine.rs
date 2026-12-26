use crate::models::{
    DuplicateFile, DuplicateGroup, DuplicateIssue, DuplicateIssueKind, DuplicateProgress,
    DuplicateReport, DuplicateStatus, FileIdentity, ScanEntry, ScanEntryKind, ScanStatus,
};
use crate::scanner::{CancellationToken, is_link_like, system_time_to_ms, validate_root};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fmt;
use std::fs::{self, File, Metadata};
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

pub const DEFAULT_CHUNK_SIZE: usize = 64 * 1024;
pub const DEFAULT_PROGRESS_INTERVAL: Duration = Duration::from_millis(100);
pub const MAX_DUPLICATE_GROUPS: usize = 100;
pub const MAX_FILES_PER_GROUP: usize = 100;
pub const MAX_DUPLICATE_ISSUES: usize = 50;

#[derive(Debug, Clone)]
pub struct DuplicateOptions {
    pub chunk_size: usize,
    pub progress_interval: Duration,
    pub max_groups: usize,
    pub max_files_per_group: usize,
    pub max_issue_preview: usize,
}

impl Default for DuplicateOptions {
    fn default() -> Self {
        Self {
            chunk_size: DEFAULT_CHUNK_SIZE,
            progress_interval: DEFAULT_PROGRESS_INTERVAL,
            max_groups: MAX_DUPLICATE_GROUPS,
            max_files_per_group: MAX_FILES_PER_GROUP,
            max_issue_preview: MAX_DUPLICATE_ISSUES,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DuplicateError {
    InvalidRoot(String),
}

impl fmt::Display for DuplicateError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidRoot(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for DuplicateError {}

#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
enum PhysicalKey {
    Known(FileIdentity),
    Path(String),
}

#[derive(Debug, Clone)]
struct Candidate {
    relative_path: String,
    name: String,
    size_bytes: u64,
    modified_at_ms: Option<i64>,
    path: PathBuf,
}

struct HashedCandidate {
    candidate: Candidate,
    physical_key: PhysicalKey,
}

struct CachedHash {
    hash: String,
    size_bytes: u64,
    modified_at: Option<SystemTime>,
}

enum CandidateOutcome {
    Hashed {
        hash: String,
        physical_key: PhysicalKey,
    },
    Reused {
        hash: String,
        physical_key: PhysicalKey,
    },
    Issue(DuplicateIssue),
    Cancelled,
}

enum HashStreamError {
    Cancelled,
    Changed(String),
    Io(io::Error),
}

struct IssueBuffer {
    preview: Vec<DuplicateIssue>,
    total: u64,
    limit: usize,
}

impl IssueBuffer {
    fn new(limit: usize) -> Self {
        Self {
            preview: Vec::new(),
            total: 0,
            limit,
        }
    }

    fn push(&mut self, issue: DuplicateIssue) {
        self.total = self.total.saturating_add(1);
        if self.preview.len() < self.limit {
            self.preview.push(issue);
        }
    }
}

struct ProgressReporter<'a, F: Fn(DuplicateProgress)> {
    callback: &'a F,
    started: Instant,
    interval: Duration,
    last_emit: Instant,
}

impl<'a, F: Fn(DuplicateProgress)> ProgressReporter<'a, F> {
    fn new(callback: &'a F, interval: Duration) -> Self {
        let now = Instant::now();
        Self {
            callback,
            started: now,
            interval,
            last_emit: now,
        }
    }

    fn emit(&mut self, progress: &DuplicateProgress, force: bool) {
        let now = Instant::now();
        if !force && now.duration_since(self.last_emit) < self.interval {
            return;
        }

        self.last_emit = now;
        let mut snapshot = progress.clone();
        snapshot.elapsed_ms = u64::try_from(self.started.elapsed().as_millis()).unwrap_or(u64::MAX);
        (self.callback)(snapshot);
    }
}

struct DetectionHooks<'a, F, H> {
    cancellation: &'a CancellationToken,
    on_progress: F,
    after_chunk: H,
}

pub fn detect_duplicates<F>(
    scan_id: &str,
    root: &Path,
    entries: &[ScanEntry],
    scan_status: ScanStatus,
    cancellation: &CancellationToken,
    options: &DuplicateOptions,
    on_progress: F,
) -> Result<DuplicateReport, DuplicateError>
where
    F: Fn(DuplicateProgress),
{
    detect_duplicates_internal(
        scan_id,
        root,
        entries,
        scan_status,
        options,
        DetectionHooks {
            cancellation,
            on_progress,
            after_chunk: |_: &Path, _: u64| {},
        },
    )
}

fn detect_duplicates_internal<F, H>(
    scan_id: &str,
    root: &Path,
    entries: &[ScanEntry],
    scan_status: ScanStatus,
    options: &DuplicateOptions,
    hooks: DetectionHooks<'_, F, H>,
) -> Result<DuplicateReport, DuplicateError>
where
    F: Fn(DuplicateProgress),
    H: FnMut(&Path, u64),
{
    let DetectionHooks {
        cancellation,
        on_progress,
        mut after_chunk,
    } = hooks;
    let canonical_root =
        validate_root(root).map_err(|error| DuplicateError::InvalidRoot(error.to_string()))?;
    let mut issues = IssueBuffer::new(options.max_issue_preview);
    let mut seen_paths = HashSet::new();
    let mut size_groups: BTreeMap<u64, Vec<Candidate>> = BTreeMap::new();

    for entry in entries
        .iter()
        .filter(|entry| entry.kind == ScanEntryKind::File)
    {
        if !seen_paths.insert(entry.relative_path.clone()) {
            continue;
        }

        let Some(path) = join_relative_path(&canonical_root, &entry.relative_path) else {
            issues.push(boundary_issue(&entry.relative_path));
            continue;
        };

        size_groups
            .entry(entry.size_bytes)
            .or_default()
            .push(Candidate {
                relative_path: entry.relative_path.clone(),
                name: entry.name.clone(),
                size_bytes: entry.size_bytes,
                modified_at_ms: entry.modified_at_ms,
                path,
            });
    }

    let mut candidates = size_groups
        .into_values()
        .filter(|group| group.len() >= 2)
        .flatten()
        .collect::<Vec<_>>();
    candidates.sort_by(|left, right| {
        left.size_bytes
            .cmp(&right.size_bytes)
            .then_with(|| left.relative_path.cmp(&right.relative_path))
    });

    let candidate_file_count = candidates.len() as u64;
    let mut progress = DuplicateProgress {
        candidates_processed: 0,
        candidate_file_count,
        files_hashed: 0,
        bytes_hashed: 0,
        current_path: None,
        elapsed_ms: 0,
    };
    let mut reporter = ProgressReporter::new(&on_progress, options.progress_interval);
    reporter.emit(&progress, true);

    let mut hashed_groups: BTreeMap<(u64, String), Vec<HashedCandidate>> = BTreeMap::new();
    let mut identity_cache: HashMap<FileIdentity, CachedHash> = HashMap::new();
    let mut buffer = vec![0_u8; options.chunk_size.max(1)];
    let mut cancelled = cancellation.is_cancelled();

    for candidate in candidates {
        if cancellation.is_cancelled() {
            cancelled = true;
            break;
        }

        progress.current_path = Some(candidate.relative_path.clone());
        reporter.emit(&progress, false);

        let outcome = process_candidate(
            &candidate,
            &canonical_root,
            &mut buffer,
            cancellation,
            &mut identity_cache,
            |bytes| {
                progress.bytes_hashed = progress.bytes_hashed.saturating_add(bytes);
                reporter.emit(&progress, false);
            },
            |path, bytes_read| after_chunk(path, bytes_read),
        );

        match outcome {
            CandidateOutcome::Hashed { hash, physical_key } => {
                progress.files_hashed = progress.files_hashed.saturating_add(1);
                hashed_groups
                    .entry((candidate.size_bytes, hash))
                    .or_default()
                    .push(HashedCandidate {
                        candidate,
                        physical_key,
                    });
            }
            CandidateOutcome::Reused { hash, physical_key } => {
                hashed_groups
                    .entry((candidate.size_bytes, hash))
                    .or_default()
                    .push(HashedCandidate {
                        candidate,
                        physical_key,
                    });
            }
            CandidateOutcome::Issue(issue) => issues.push(issue),
            CandidateOutcome::Cancelled => {
                cancelled = true;
                break;
            }
        }

        progress.candidates_processed = progress.candidates_processed.saturating_add(1);
        reporter.emit(&progress, false);
    }

    progress.current_path = None;
    reporter.emit(&progress, true);

    let mut groups = Vec::new();
    let mut total_reclaimable_bytes = 0_u64;

    for ((size_bytes, hash), candidates) in hashed_groups {
        let physical_keys = candidates
            .iter()
            .map(|item| item.physical_key.clone())
            .collect::<BTreeSet<_>>();
        let physical_file_count = physical_keys.len() as u64;

        if candidates.len() < 2 || physical_file_count < 2 {
            continue;
        }

        let physical_groups = physical_keys
            .iter()
            .enumerate()
            .map(|(index, key)| (key.clone(), u32::try_from(index).unwrap_or(u32::MAX)))
            .collect::<HashMap<_, _>>();

        let mut known_identity_counts: HashMap<FileIdentity, usize> = HashMap::new();
        for item in &candidates {
            if let PhysicalKey::Known(identity) = &item.physical_key {
                *known_identity_counts.entry(*identity).or_insert(0) += 1;
            }
        }

        let reclaimable_bytes = size_bytes.saturating_mul(physical_file_count.saturating_sub(1));
        let mut files = candidates;
        files.sort_by(|left, right| {
            left.candidate
                .relative_path
                .cmp(&right.candidate.relative_path)
        });
        let file_count = files.len() as u64;
        let files_truncated = files.len() > options.max_files_per_group;
        let duplicate_files = files
            .into_iter()
            .take(options.max_files_per_group)
            .map(|item| DuplicateFile {
                relative_path: item.candidate.relative_path,
                name: item.candidate.name,
                size_bytes: item.candidate.size_bytes,
                modified_at_ms: item.candidate.modified_at_ms,
                hard_link: matches!(
                    &item.physical_key,
                    PhysicalKey::Known(identity)
                        if known_identity_counts.get(identity).copied().unwrap_or(0) > 1
                ),
                physical_group: physical_groups
                    .get(&item.physical_key)
                    .copied()
                    .unwrap_or_default(),
                physical_id: match &item.physical_key {
                    PhysicalKey::Known(identity) => Some(*identity),
                    PhysicalKey::Path(_) => None,
                },
            })
            .collect();

        total_reclaimable_bytes = total_reclaimable_bytes.saturating_add(reclaimable_bytes);
        groups.push(DuplicateGroup {
            hash,
            size_bytes,
            file_count,
            physical_file_count,
            files: duplicate_files,
            reclaimable_bytes,
            files_truncated,
        });
    }

    groups.sort_by(|left, right| {
        right
            .reclaimable_bytes
            .cmp(&left.reclaimable_bytes)
            .then_with(|| right.size_bytes.cmp(&left.size_bytes))
            .then_with(|| left.hash.cmp(&right.hash))
    });

    let total_group_count = groups.len() as u64;
    let groups_truncated = groups.len() > options.max_groups;
    groups.truncate(options.max_groups);

    let status = if cancelled {
        DuplicateStatus::Cancelled
    } else {
        DuplicateStatus::Completed
    };

    Ok(DuplicateReport {
        scan_id: scan_id.to_string(),
        scan_status,
        status,
        groups,
        total_group_count,
        total_reclaimable_bytes,
        groups_truncated,
        candidate_file_count,
        hashed_file_count: progress.files_hashed,
        hashed_bytes: progress.bytes_hashed,
        issues: issues.preview,
        total_issue_count: issues.total,
        failure_message: None,
    })
}

pub fn failed_duplicate_report(
    scan_id: impl Into<String>,
    scan_status: ScanStatus,
    failure_message: impl Into<String>,
) -> DuplicateReport {
    DuplicateReport {
        scan_id: scan_id.into(),
        scan_status,
        status: DuplicateStatus::Failed,
        groups: Vec::new(),
        total_group_count: 0,
        total_reclaimable_bytes: 0,
        groups_truncated: false,
        candidate_file_count: 0,
        hashed_file_count: 0,
        hashed_bytes: 0,
        issues: Vec::new(),
        total_issue_count: 0,
        failure_message: Some(failure_message.into()),
    }
}

fn process_candidate<P, H>(
    candidate: &Candidate,
    root: &Path,
    buffer: &mut [u8],
    cancellation: &CancellationToken,
    identity_cache: &mut HashMap<FileIdentity, CachedHash>,
    mut on_bytes: P,
    mut after_chunk: H,
) -> CandidateOutcome
where
    P: FnMut(u64),
    H: FnMut(&Path, u64),
{
    if cancellation.is_cancelled() {
        return CandidateOutcome::Cancelled;
    }

    let link_metadata = match fs::symlink_metadata(&candidate.path) {
        Ok(metadata) => metadata,
        Err(error) => {
            return CandidateOutcome::Issue(issue_for_io(&candidate.relative_path, &error));
        }
    };

    if is_link_like(&link_metadata.file_type(), &link_metadata) {
        return CandidateOutcome::Issue(symlink_issue(&candidate.relative_path));
    }

    if !link_metadata.is_file() {
        return CandidateOutcome::Issue(changed_issue(
            &candidate.relative_path,
            "The file is no longer a regular file.",
        ));
    }

    let canonical_path = match fs::canonicalize(&candidate.path) {
        Ok(path) => path,
        Err(error) => {
            return CandidateOutcome::Issue(issue_for_io(&candidate.relative_path, &error));
        }
    };

    if !canonical_path.starts_with(root) {
        return CandidateOutcome::Issue(boundary_issue(&candidate.relative_path));
    }

    let mut file = match File::open(&canonical_path) {
        Ok(file) => file,
        Err(error) => {
            return CandidateOutcome::Issue(issue_for_io(&candidate.relative_path, &error));
        }
    };

    let before = match file.metadata() {
        Ok(metadata) => metadata,
        Err(error) => {
            return CandidateOutcome::Issue(issue_for_io(&candidate.relative_path, &error));
        }
    };

    if !before.is_file() {
        return CandidateOutcome::Issue(changed_issue(
            &candidate.relative_path,
            "The file is no longer a regular file.",
        ));
    }

    if before.len() != candidate.size_bytes {
        return CandidateOutcome::Issue(changed_issue(
            &candidate.relative_path,
            "The file size changed after the scan.",
        ));
    }

    let modified_before = modified_time(&before);
    if let (Some(scan_modified), Some(current_modified)) = (
        candidate.modified_at_ms,
        modified_before.and_then(system_time_to_ms),
    ) && scan_modified != current_modified
    {
        return CandidateOutcome::Issue(changed_issue(
            &candidate.relative_path,
            "The file was modified after the scan.",
        ));
    }

    let identity = physical_identity(&file, &before);
    let physical_key = identity
        .map(PhysicalKey::Known)
        .unwrap_or_else(|| PhysicalKey::Path(candidate.relative_path.clone()));

    if let Some(identity) = identity
        && let Some(cached) = identity_cache.get(&identity)
        && cached.size_bytes == before.len()
        && cached.modified_at == modified_before
    {
        return CandidateOutcome::Reused {
            hash: cached.hash.clone(),
            physical_key,
        };
    }

    let hash = match hash_stream(
        &mut file,
        candidate.size_bytes,
        buffer,
        cancellation,
        &mut on_bytes,
        |bytes_read| after_chunk(&canonical_path, bytes_read),
    ) {
        Ok(hash) => hash,
        Err(HashStreamError::Cancelled) => return CandidateOutcome::Cancelled,
        Err(HashStreamError::Changed(message)) => {
            return CandidateOutcome::Issue(changed_issue(&candidate.relative_path, message));
        }
        Err(HashStreamError::Io(error)) => {
            return CandidateOutcome::Issue(issue_for_io(&candidate.relative_path, &error));
        }
    };

    let after = match file.metadata() {
        Ok(metadata) => metadata,
        Err(error) => {
            return CandidateOutcome::Issue(issue_for_io(&candidate.relative_path, &error));
        }
    };

    if !after.is_file()
        || after.len() != before.len()
        || modified_time(&after) != modified_before
        || physical_identity(&file, &after) != identity
    {
        return CandidateOutcome::Issue(changed_issue(
            &candidate.relative_path,
            "The file changed while it was being hashed.",
        ));
    }

    let path_metadata = match fs::symlink_metadata(&canonical_path) {
        Ok(metadata) => metadata,
        Err(error) => {
            return CandidateOutcome::Issue(issue_for_io(&candidate.relative_path, &error));
        }
    };

    if is_link_like(&path_metadata.file_type(), &path_metadata) {
        return CandidateOutcome::Issue(symlink_issue(&candidate.relative_path));
    }

    if !path_metadata.is_file()
        || path_metadata.len() != before.len()
        || modified_time(&path_metadata) != modified_before
    {
        return CandidateOutcome::Issue(changed_issue(
            &candidate.relative_path,
            "The file at this path changed while it was being hashed.",
        ));
    }

    let path_file = match File::open(&canonical_path) {
        Ok(file) => file,
        Err(error) => {
            return CandidateOutcome::Issue(issue_for_io(&candidate.relative_path, &error));
        }
    };

    let path_file_metadata = match path_file.metadata() {
        Ok(metadata) => metadata,
        Err(error) => {
            return CandidateOutcome::Issue(issue_for_io(&candidate.relative_path, &error));
        }
    };

    if !path_file_metadata.is_file()
        || path_file_metadata.len() != before.len()
        || modified_time(&path_file_metadata) != modified_before
        || physical_identity(&path_file, &path_file_metadata) != identity
    {
        return CandidateOutcome::Issue(changed_issue(
            &candidate.relative_path,
            "The file at this path changed while it was being hashed.",
        ));
    }

    if let Some(identity) = identity {
        identity_cache.insert(
            identity,
            CachedHash {
                hash: hash.clone(),
                size_bytes: before.len(),
                modified_at: modified_before,
            },
        );
    }

    CandidateOutcome::Hashed { hash, physical_key }
}

fn hash_stream<R, B, A>(
    reader: &mut R,
    expected_len: u64,
    buffer: &mut [u8],
    cancellation: &CancellationToken,
    mut on_bytes: B,
    mut after_chunk: A,
) -> Result<String, HashStreamError>
where
    R: Read,
    B: FnMut(u64),
    A: FnMut(u64),
{
    let mut hasher = blake3::Hasher::new();
    let mut total_read = 0_u64;

    loop {
        if cancellation.is_cancelled() {
            return Err(HashStreamError::Cancelled);
        }

        let bytes_read = loop {
            match reader.read(buffer) {
                Ok(0) => return finish_hash(hasher, total_read, expected_len),
                Ok(count) => break count,
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {
                    if cancellation.is_cancelled() {
                        return Err(HashStreamError::Cancelled);
                    }
                    continue;
                }
                Err(error) => return Err(HashStreamError::Io(error)),
            }
        };

        total_read = total_read.saturating_add(bytes_read as u64);
        if total_read > expected_len {
            return Err(HashStreamError::Changed(
                "The file grew while it was being hashed.".into(),
            ));
        }

        hasher.update(&buffer[..bytes_read]);
        on_bytes(bytes_read as u64);
        after_chunk(total_read);

        if cancellation.is_cancelled() {
            return Err(HashStreamError::Cancelled);
        }
    }
}

fn finish_hash(
    hasher: blake3::Hasher,
    total_read: u64,
    expected_len: u64,
) -> Result<String, HashStreamError> {
    if total_read != expected_len {
        return Err(HashStreamError::Changed(
            "The file size changed while it was being hashed.".into(),
        ));
    }

    Ok(hasher.finalize().to_hex().to_string())
}

pub(crate) fn join_relative_path(root: &Path, relative_path: &str) -> Option<PathBuf> {
    if relative_path.is_empty() {
        return None;
    }

    let mut path = root.to_path_buf();
    let mut parts = 0_usize;

    for component in Path::new(relative_path).components() {
        match component {
            Component::Normal(part) => {
                path.push(part);
                parts += 1;
            }
            _ => return None,
        }
    }

    (parts > 0).then_some(path)
}

fn modified_time(metadata: &Metadata) -> Option<SystemTime> {
    metadata.modified().ok()
}

#[cfg(unix)]
pub(crate) fn physical_identity(_file: &File, metadata: &Metadata) -> Option<FileIdentity> {
    use std::os::unix::fs::MetadataExt;

    Some(FileIdentity {
        volume: metadata.dev(),
        index: metadata.ino(),
    })
}

#[cfg(windows)]
pub(crate) fn physical_identity(file: &File, _metadata: &Metadata) -> Option<FileIdentity> {
    let information = windows_file_information(file)?;

    Some(FileIdentity {
        volume: u64::from(information.dwVolumeSerialNumber),
        index: (u64::from(information.nFileIndexHigh) << 32) | u64::from(information.nFileIndexLow),
    })
}

#[cfg(not(any(unix, windows)))]
pub(crate) fn physical_identity(_file: &File, _metadata: &Metadata) -> Option<FileIdentity> {
    None
}

#[cfg(unix)]
pub(crate) fn hard_link_count(_file: &File, metadata: &Metadata) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;

    Some(metadata.nlink())
}

#[cfg(windows)]
pub(crate) fn hard_link_count(file: &File, _metadata: &Metadata) -> Option<u64> {
    windows_file_information(file).map(|information| u64::from(information.nNumberOfLinks))
}

#[cfg(not(any(unix, windows)))]
pub(crate) fn hard_link_count(_file: &File, _metadata: &Metadata) -> Option<u64> {
    None
}

#[cfg(windows)]
fn windows_file_information(
    file: &File,
) -> Option<windows_sys::Win32::Storage::FileSystem::BY_HANDLE_FILE_INFORMATION> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
    };

    let mut information = BY_HANDLE_FILE_INFORMATION {
        dwFileAttributes: 0,
        ftCreationTime: Default::default(),
        ftLastAccessTime: Default::default(),
        ftLastWriteTime: Default::default(),
        dwVolumeSerialNumber: 0,
        nFileSizeHigh: 0,
        nFileSizeLow: 0,
        nNumberOfLinks: 0,
        nFileIndexHigh: 0,
        nFileIndexLow: 0,
    };
    let succeeded =
        unsafe { GetFileInformationByHandle(file.as_raw_handle().cast(), &mut information) };

    (succeeded != 0).then_some(information)
}

fn classify_io_error(error: &io::Error) -> DuplicateIssueKind {
    match error.kind() {
        io::ErrorKind::PermissionDenied => DuplicateIssueKind::PermissionDenied,
        io::ErrorKind::NotFound => DuplicateIssueKind::NotFound,
        _ => DuplicateIssueKind::IoError,
    }
}

fn issue_for_io(path: &str, error: &io::Error) -> DuplicateIssue {
    let kind = classify_io_error(error);
    let message = match kind {
        DuplicateIssueKind::PermissionDenied => {
            format!("Permission denied while hashing this file ({error}).")
        }
        DuplicateIssueKind::NotFound => "The file disappeared during duplicate detection.".into(),
        _ => format!("Filesystem error while hashing this file: {error}"),
    };

    DuplicateIssue {
        kind,
        path: path.to_string(),
        message,
    }
}

fn changed_issue(path: &str, message: impl Into<String>) -> DuplicateIssue {
    DuplicateIssue {
        kind: DuplicateIssueKind::Changed,
        path: path.to_string(),
        message: message.into(),
    }
}

fn boundary_issue(path: &str) -> DuplicateIssue {
    DuplicateIssue {
        kind: DuplicateIssueKind::BoundaryViolation,
        path: path.to_string(),
        message: "Skipped an entry outside the selected root directory.".into(),
    }
}

fn symlink_issue(path: &str) -> DuplicateIssue {
    DuplicateIssue {
        kind: DuplicateIssueKind::SymlinkSkipped,
        path: path.to_string(),
        message: "Symbolic link or reparse point was skipped during duplicate detection.".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scanner::test_support::{create_directory_link, remove_directory_link};
    use std::sync::{Arc, Mutex};

    fn write_file(root: &Path, relative_path: &str, contents: &[u8]) -> PathBuf {
        let path = root.join(relative_path);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("fixture parent directory should be created");
        }
        fs::write(&path, contents).expect("fixture file should be written");
        path
    }

    fn entry(relative_path: &str, size_bytes: u64) -> ScanEntry {
        let name = Path::new(relative_path)
            .file_name()
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_else(|| relative_path.to_string());

        ScanEntry {
            relative_path: relative_path.into(),
            absolute_path: relative_path.into(),
            name,
            kind: ScanEntryKind::File,
            extension: None,
            size_bytes,
            modified_at_ms: None,
            created_at_ms: None,
        }
    }

    fn entry_from_scan_metadata(root: &Path, relative_path: &str) -> ScanEntry {
        let metadata =
            fs::metadata(root.join(relative_path)).expect("fixture metadata should be readable");
        let mut item = entry(relative_path, metadata.len());
        item.modified_at_ms = metadata.modified().ok().and_then(system_time_to_ms);
        item
    }

    fn options(chunk_size: usize) -> DuplicateOptions {
        DuplicateOptions {
            chunk_size,
            progress_interval: Duration::ZERO,
            ..DuplicateOptions::default()
        }
    }

    fn collect_progress() -> (
        Arc<Mutex<Vec<DuplicateProgress>>>,
        impl Fn(DuplicateProgress),
    ) {
        let snapshots = Arc::new(Mutex::new(Vec::new()));
        let callback_snapshots = Arc::clone(&snapshots);
        let callback = move |progress: DuplicateProgress| {
            callback_snapshots
                .lock()
                .expect("progress mutex should not be poisoned")
                .push(progress);
        };
        (snapshots, callback)
    }

    #[test]
    fn identical_files_with_different_names_and_paths_are_grouped() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        write_file(temp.path(), "alpha/report.txt", b"same content");
        write_file(temp.path(), "beta/copy.md", b"same content");
        let entries = vec![entry("alpha/report.txt", 12), entry("beta/copy.md", 12)];
        let token = CancellationToken::new();
        let (snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("duplicate detection should succeed");

        assert_eq!(report.status, DuplicateStatus::Completed);
        assert_eq!(report.scan_status, ScanStatus::Completed);
        assert_eq!(report.total_group_count, 1);
        assert_eq!(report.total_reclaimable_bytes, 12);
        assert_eq!(report.candidate_file_count, 2);
        assert_eq!(report.hashed_file_count, 2);
        assert_eq!(report.hashed_bytes, 24);
        assert_eq!(report.total_issue_count, 0);

        let group = &report.groups[0];
        assert_eq!(group.hash, blake3::hash(b"same content").to_hex().as_str());
        assert_eq!(group.size_bytes, 12);
        assert_eq!(group.file_count, 2);
        assert_eq!(group.physical_file_count, 2);
        assert_eq!(group.reclaimable_bytes, 12);
        assert!(!group.files_truncated);
        assert_eq!(
            group
                .files
                .iter()
                .map(|file| file.relative_path.as_str())
                .collect::<Vec<_>>(),
            vec!["alpha/report.txt", "beta/copy.md"]
        );
        assert!(group.files.iter().all(|file| !file.hard_link));

        let snapshots = snapshots
            .lock()
            .expect("progress mutex should not be poisoned");
        assert_eq!(
            snapshots.first().map(|item| item.candidate_file_count),
            Some(2)
        );
        let final_progress = snapshots.last().expect("progress should be reported");
        assert_eq!(final_progress.candidates_processed, 2);
        assert_eq!(final_progress.files_hashed, 2);
        assert_eq!(final_progress.bytes_hashed, 24);
    }

    #[test]
    fn same_size_files_with_different_content_are_not_duplicates() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        write_file(temp.path(), "one.bin", b"aaaa");
        write_file(temp.path(), "two.bin", b"bbbb");
        let entries = vec![entry("one.bin", 4), entry("two.bin", 4)];
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("duplicate detection should succeed");

        assert_eq!(report.status, DuplicateStatus::Completed);
        assert_eq!(report.total_group_count, 0);
        assert!(report.groups.is_empty());
        assert_eq!(report.candidate_file_count, 2);
        assert_eq!(report.hashed_file_count, 2);
        assert_eq!(report.hashed_bytes, 8);
    }

    #[test]
    fn unique_sizes_are_never_hashed() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        write_file(temp.path(), "small.bin", b"a");
        write_file(temp.path(), "medium.bin", b"bb");
        write_file(temp.path(), "large.bin", b"ccc");
        let entries = vec![
            entry("small.bin", 1),
            entry("medium.bin", 2),
            entry("large.bin", 3),
        ];
        let token = CancellationToken::new();
        let (snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("duplicate detection should succeed");

        assert_eq!(report.candidate_file_count, 0);
        assert_eq!(report.hashed_file_count, 0);
        assert_eq!(report.hashed_bytes, 0);
        assert!(report.groups.is_empty());
        assert_eq!(
            snapshots
                .lock()
                .expect("progress mutex should not be poisoned")
                .len(),
            2
        );
    }

    #[test]
    fn multiple_duplicate_groups_are_sorted_and_totalled() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        write_file(temp.path(), "large-a.bin", &[1_u8; 1024]);
        write_file(temp.path(), "large-b.bin", &[1_u8; 1024]);
        write_file(temp.path(), "small-a.bin", &[2_u8; 100]);
        write_file(temp.path(), "small-b.bin", &[2_u8; 100]);
        write_file(temp.path(), "small-c.bin", &[2_u8; 100]);
        write_file(temp.path(), "different.bin", &[3_u8; 100]);
        let entries = vec![
            entry("large-a.bin", 1024),
            entry("large-b.bin", 1024),
            entry("small-a.bin", 100),
            entry("small-b.bin", 100),
            entry("small-c.bin", 100),
            entry("different.bin", 100),
        ];
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Partial,
            &token,
            &options(4096),
            callback,
        )
        .expect("duplicate detection should succeed");

        assert_eq!(report.scan_status, ScanStatus::Partial);
        assert_eq!(report.status, DuplicateStatus::Completed);
        assert_eq!(report.total_group_count, 2);
        assert_eq!(report.total_reclaimable_bytes, 1224);
        assert_eq!(report.groups[0].size_bytes, 1024);
        assert_eq!(report.groups[0].file_count, 2);
        assert_eq!(report.groups[0].reclaimable_bytes, 1024);
        assert_eq!(report.groups[1].size_bytes, 100);
        assert_eq!(report.groups[1].file_count, 3);
        assert_eq!(report.groups[1].reclaimable_bytes, 200);
    }

    #[test]
    fn empty_scan_and_zero_byte_files_are_handled() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let token = CancellationToken::new();
        let (empty_snapshots, empty_callback) = collect_progress();

        let empty_report = detect_duplicates(
            "scan-empty",
            temp.path(),
            &[],
            ScanStatus::Completed,
            &token,
            &options(1024),
            empty_callback,
        )
        .expect("empty scan should succeed");

        assert_eq!(empty_report.status, DuplicateStatus::Completed);
        assert_eq!(empty_report.total_group_count, 0);
        assert_eq!(empty_report.candidate_file_count, 0);
        assert_eq!(
            empty_snapshots
                .lock()
                .expect("progress mutex should not be poisoned")
                .len(),
            2
        );

        write_file(temp.path(), "a-empty.txt", b"");
        write_file(temp.path(), "b-empty.txt", b"");
        write_file(temp.path(), "c-empty.txt", b"");
        let entries = vec![
            entry("a-empty.txt", 0),
            entry("b-empty.txt", 0),
            entry("c-empty.txt", 0),
        ];
        let (_snapshots, callback) = collect_progress();
        let report = detect_duplicates(
            "scan-zero",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("zero-byte files should be handled");

        assert_eq!(report.total_group_count, 1);
        let group = &report.groups[0];
        assert_eq!(group.size_bytes, 0);
        assert_eq!(group.reclaimable_bytes, 0);
        assert_eq!(group.file_count, 3);
        assert_eq!(group.physical_file_count, 3);
        assert_eq!(group.hash, blake3::hash(b"").to_hex().as_str());
    }

    #[test]
    fn large_files_are_hashed_in_chunks() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let contents = (0..24_000_usize)
            .map(|index| (index % 251) as u8)
            .collect::<Vec<_>>();
        write_file(temp.path(), "large-a.bin", &contents);
        write_file(temp.path(), "large-b.bin", &contents);
        let entries = vec![entry("large-a.bin", 24_000), entry("large-b.bin", 24_000)];
        let token = CancellationToken::new();
        let (snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(4096),
            callback,
        )
        .expect("large file detection should succeed");

        assert_eq!(report.total_group_count, 1);
        assert_eq!(report.hashed_bytes, 48_000);
        let snapshots = snapshots
            .lock()
            .expect("progress mutex should not be poisoned");
        assert!(snapshots.len() > 10);
        assert!(snapshots.iter().any(|item| {
            item.candidates_processed == 0 && item.bytes_hashed > 4096 && item.bytes_hashed < 24_000
        }));
        assert_eq!(snapshots.last().map(|item| item.bytes_hashed), Some(48_000));
    }

    #[test]
    fn large_same_size_files_differing_at_a_chunk_boundary_are_distinct() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let mut contents = vec![7_u8; 12_000];
        write_file(temp.path(), "first.bin", &contents);
        contents[4096] = 8;
        write_file(temp.path(), "second.bin", &contents);
        let entries = vec![entry("first.bin", 12_000), entry("second.bin", 12_000)];
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(4096),
            callback,
        )
        .expect("large file detection should succeed");

        assert_eq!(report.total_group_count, 0);
        assert_eq!(report.hashed_bytes, 24_000);
    }

    #[test]
    fn files_that_disappear_before_hashing_are_reported_safely() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let missing = write_file(temp.path(), "missing.bin", b"1234");
        write_file(temp.path(), "present.bin", b"1234");
        let entries = vec![entry("missing.bin", 4), entry("present.bin", 4)];
        fs::remove_file(missing).expect("fixture file should be removable");
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("missing file should not abort duplicate detection");

        assert_eq!(report.status, DuplicateStatus::Completed);
        assert_eq!(report.total_group_count, 0);
        assert_eq!(report.total_issue_count, 1);
        assert_eq!(report.issues[0].kind, DuplicateIssueKind::NotFound);
        assert_eq!(report.issues[0].path, "missing.bin");
        assert_eq!(report.hashed_file_count, 1);
    }

    #[test]
    fn files_changed_after_the_scan_are_reported_as_changed() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let changed = write_file(temp.path(), "changed.bin", b"1234");
        write_file(temp.path(), "stable.bin", b"1234");
        let entries = vec![entry("changed.bin", 4), entry("stable.bin", 4)];
        fs::write(&changed, b"changed length").expect("fixture should be modified");
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("changed file should not abort duplicate detection");

        assert_eq!(report.total_group_count, 0);
        assert_eq!(report.total_issue_count, 1);
        assert_eq!(report.issues[0].kind, DuplicateIssueKind::Changed);
        assert_eq!(report.issues[0].path, "changed.bin");
    }

    #[test]
    fn files_modified_after_scan_with_the_same_size_are_reported_as_changed() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let changed = write_file(temp.path(), "changed.bin", b"AAAA");
        write_file(temp.path(), "stable.bin", b"CCCC");
        let entries = vec![
            entry_from_scan_metadata(temp.path(), "changed.bin"),
            entry_from_scan_metadata(temp.path(), "stable.bin"),
        ];
        std::thread::sleep(Duration::from_millis(25));
        fs::write(&changed, b"CCCC").expect("fixture should be modified with the same length");
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("changed file should not abort duplicate detection");

        assert_eq!(report.total_group_count, 0);
        assert_eq!(report.total_issue_count, 1);
        assert_eq!(report.issues[0].kind, DuplicateIssueKind::Changed);
        assert_eq!(report.issues[0].path, "changed.bin");
        assert_eq!(report.hashed_file_count, 1);
    }

    #[test]
    fn files_that_change_during_hashing_are_discarded() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        write_file(temp.path(), "volatile.bin", &vec![5_u8; 12_000]);
        write_file(temp.path(), "stable.bin", &vec![5_u8; 12_000]);
        let entries = vec![entry("volatile.bin", 12_000), entry("stable.bin", 12_000)];
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();
        let target = fs::canonicalize(temp.path().join("volatile.bin"))
            .expect("fixture path should be canonicalizable");
        let mut mutated = false;

        let report = detect_duplicates_internal(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &options(4096),
            DetectionHooks {
                cancellation: &token,
                on_progress: callback,
                after_chunk: |path: &Path, bytes_read: u64| {
                    if !mutated && path == target && bytes_read >= 4096 {
                        mutated = true;
                        let file = fs::OpenOptions::new()
                            .write(true)
                            .open(path)
                            .expect("fixture should be writable");
                        file.set_len(12_001)
                            .expect("fixture should be extendable while hashing");
                    }
                },
            },
        )
        .expect("changed file should not abort duplicate detection");

        assert_eq!(report.total_group_count, 0);
        assert_eq!(report.total_issue_count, 1);
        assert_eq!(report.issues[0].kind, DuplicateIssueKind::Changed);
        assert_eq!(report.issues[0].path, "volatile.bin");
        assert_eq!(report.hashed_file_count, 1);
    }

    #[test]
    fn files_replaced_at_the_same_path_during_hashing_are_discarded() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        write_file(temp.path(), "volatile.bin", &vec![5_u8; 12_000]);
        write_file(temp.path(), "stable.bin", &vec![5_u8; 12_000]);
        let entries = vec![entry("volatile.bin", 12_000), entry("stable.bin", 12_000)];
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();
        let target = fs::canonicalize(temp.path().join("volatile.bin"))
            .expect("fixture path should be canonicalizable");
        let backup = temp.path().join("volatile-original.bin");
        let mut replaced = false;

        let report = detect_duplicates_internal(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &options(4096),
            DetectionHooks {
                cancellation: &token,
                on_progress: callback,
                after_chunk: |path: &Path, bytes_read: u64| {
                    if !replaced && path == target && bytes_read >= 4096 {
                        replaced = true;
                        fs::rename(path, &backup)
                            .expect("fixture should be renameable while open for reading");
                        fs::write(path, vec![9_u8; 12_000])
                            .expect("replacement file should be written");
                    }
                },
            },
        )
        .expect("replaced file should not abort duplicate detection");

        assert_eq!(report.total_group_count, 0);
        assert_eq!(report.total_issue_count, 1);
        assert_eq!(report.issues[0].kind, DuplicateIssueKind::Changed);
        assert_eq!(report.issues[0].path, "volatile.bin");
        assert_eq!(report.hashed_file_count, 1);
    }

    #[test]
    fn cancellation_stops_hashing_and_reports_cancelled_status() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        write_file(temp.path(), "first.bin", &vec![9_u8; 12_000]);
        write_file(temp.path(), "second.bin", &vec![9_u8; 12_000]);
        let entries = vec![entry("first.bin", 12_000), entry("second.bin", 12_000)];
        let token = CancellationToken::new();
        let (snapshots, callback) = collect_progress();
        let target = fs::canonicalize(temp.path().join("first.bin"))
            .expect("fixture path should be canonicalizable");

        let report = detect_duplicates_internal(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Cancelled,
            &options(4096),
            DetectionHooks {
                cancellation: &token,
                on_progress: callback,
                after_chunk: |path: &Path, _bytes_read: u64| {
                    if path == target {
                        token.cancel();
                    }
                },
            },
        )
        .expect("cancellation should return a cancelled report");

        assert_eq!(report.status, DuplicateStatus::Cancelled);
        assert_eq!(report.scan_status, ScanStatus::Cancelled);
        assert_eq!(report.total_group_count, 0);
        assert_eq!(report.hashed_file_count, 0);
        assert!(report.hashed_bytes > 0);
        assert!(report.hashed_bytes < 12_000);

        let snapshots = snapshots
            .lock()
            .expect("progress mutex should not be poisoned");
        assert!(snapshots.iter().any(|item| item.bytes_hashed > 0));
        assert_eq!(
            snapshots.last().map(|item| item.candidates_processed),
            Some(0)
        );
    }

    #[test]
    fn pre_cancelled_detection_does_not_hash_files() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        write_file(temp.path(), "first.bin", b"same");
        write_file(temp.path(), "second.bin", b"same");
        let entries = vec![entry("first.bin", 4), entry("second.bin", 4)];
        let token = CancellationToken::new();
        token.cancel();
        let (snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("pre-cancelled detection should return a report");

        assert_eq!(report.status, DuplicateStatus::Cancelled);
        assert_eq!(report.hashed_file_count, 0);
        assert_eq!(report.hashed_bytes, 0);
        assert!(report.groups.is_empty());
        let snapshots = snapshots
            .lock()
            .expect("progress mutex should not be poisoned");
        assert_eq!(snapshots.last().map(|item| item.files_hashed), Some(0));
    }

    #[test]
    fn hard_links_do_not_inflate_reclaimable_space() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let original = write_file(temp.path(), "original.bin", &[4_u8; 256]);
        let linked = temp.path().join("linked.bin");
        fs::hard_link(&original, &linked).expect("fixture hard link should be created");
        write_file(temp.path(), "independent.bin", &[4_u8; 256]);
        let entries = vec![
            entry("original.bin", 256),
            entry("linked.bin", 256),
            entry("independent.bin", 256),
        ];
        let token = CancellationToken::new();
        let (snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("hard links should be handled");

        assert_eq!(report.total_group_count, 1);
        let group = &report.groups[0];
        assert_eq!(group.file_count, 3);
        assert_eq!(group.physical_file_count, 2);
        assert_eq!(group.reclaimable_bytes, 256);
        assert_eq!(report.total_reclaimable_bytes, 256);
        assert_eq!(report.hashed_file_count, 2);
        let linked_file = group
            .files
            .iter()
            .find(|file| file.relative_path == "linked.bin")
            .expect("linked file should be listed");
        assert!(linked_file.hard_link);
        let original_file = group
            .files
            .iter()
            .find(|file| file.relative_path == "original.bin")
            .expect("original file should be listed");
        assert!(original_file.hard_link);
        let independent_file = group
            .files
            .iter()
            .find(|file| file.relative_path == "independent.bin")
            .expect("independent file should be listed");
        assert!(!independent_file.hard_link);

        let snapshots = snapshots
            .lock()
            .expect("progress mutex should not be poisoned");
        assert_eq!(snapshots.last().map(|item| item.files_hashed), Some(2));
    }

    #[test]
    fn hard_link_only_pairs_do_not_form_duplicate_groups() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let original = write_file(temp.path(), "one.bin", &[6_u8; 128]);
        fs::hard_link(&original, temp.path().join("two.bin")).expect("hard link should be created");
        let entries = vec![entry("one.bin", 128), entry("two.bin", 128)];
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("hard-link-only pair should be handled");

        assert_eq!(report.total_group_count, 0);
        assert!(report.groups.is_empty());
        assert_eq!(report.hashed_file_count, 1);
    }

    #[test]
    fn boundary_violations_and_symlinks_are_skipped() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let outside = tempfile::tempdir().expect("outside directory should be created");
        let root = temp.path();
        write_file(root, "inside.bin", b"same-size");
        write_file(outside.path(), "outside.bin", b"same-size");
        let link = root.join("linked-dir");
        create_directory_link(&link, outside.path()).expect("directory link should be created");

        let entries = vec![
            entry("inside.bin", 9),
            entry("../outside.bin", 9),
            entry("linked-dir", 9),
        ];
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();

        let report = detect_duplicates(
            "scan-1",
            root,
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        )
        .expect("invalid entries should be skipped safely");

        assert_eq!(report.total_group_count, 0);
        assert_eq!(report.total_issue_count, 2);
        assert_eq!(report.issues[0].kind, DuplicateIssueKind::BoundaryViolation);
        assert_eq!(report.issues[1].kind, DuplicateIssueKind::SymlinkSkipped);
        assert_eq!(report.candidate_file_count, 2);
        assert_eq!(report.hashed_file_count, 1);

        remove_directory_link(&link).expect("directory link should be removed");
    }

    #[test]
    fn symlink_root_is_rejected() {
        let target = tempfile::tempdir().expect("target directory should be created");
        write_file(target.path(), "file.bin", b"content");
        let parent = tempfile::tempdir().expect("parent directory should be created");
        let link = parent.path().join("root-link");
        create_directory_link(&link, target.path()).expect("directory link should be created");
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();

        let result = detect_duplicates(
            "scan-1",
            &link,
            &[],
            ScanStatus::Completed,
            &token,
            &options(1024),
            callback,
        );

        assert!(matches!(result, Err(DuplicateError::InvalidRoot(_))));

        remove_directory_link(&link).expect("directory link should be removed");
    }

    #[test]
    fn result_payloads_are_capped_without_losing_totals() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        for index in 0..3_u64 {
            let size = ((index + 1) * 32) as usize;
            let contents = vec![(index + 1) as u8; size];
            let name_a = format!("group-{index}-a.bin");
            let name_b = format!("group-{index}-b.bin");
            let name_c = format!("group-{index}-c.bin");
            write_file(temp.path(), &name_a, &contents);
            write_file(temp.path(), &name_b, &contents);
            write_file(temp.path(), &name_c, &contents);
        }
        let entries = (0..3_u64)
            .flat_map(|index| {
                let size = (index + 1) * 32;
                ["a", "b", "c"]
                    .into_iter()
                    .map(move |suffix| entry(&format!("group-{index}-{suffix}.bin"), size))
            })
            .collect::<Vec<_>>();
        let token = CancellationToken::new();
        let (_snapshots, callback) = collect_progress();
        let capped = DuplicateOptions {
            chunk_size: 1024,
            progress_interval: Duration::ZERO,
            max_groups: 2,
            max_files_per_group: 2,
            max_issue_preview: 1,
        };

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &capped,
            callback,
        )
        .expect("capped detection should succeed");

        assert_eq!(report.total_group_count, 3);
        assert_eq!(report.groups.len(), 2);
        assert!(report.groups_truncated);
        assert_eq!(
            report.total_reclaimable_bytes,
            (64 * 2) + (96 * 2) + (32 * 2)
        );
        assert_eq!(report.groups[0].size_bytes, 96);
        assert_eq!(report.groups[1].size_bytes, 64);
        for group in &report.groups {
            assert_eq!(group.file_count, 3);
            assert_eq!(group.files.len(), 2);
            assert!(group.files_truncated);
            assert_eq!(group.reclaimable_bytes, group.size_bytes * 2);
        }

        let missing_entries = (0..3)
            .map(|index| entry(&format!("missing-{index}.bin"), 16))
            .collect::<Vec<_>>();
        let mut missing_options = capped;
        missing_options.max_groups = 10;
        let (_snapshots, callback) = collect_progress();
        let missing_report = detect_duplicates(
            "scan-2",
            temp.path(),
            &missing_entries,
            ScanStatus::Completed,
            &token,
            &missing_options,
            callback,
        )
        .expect("missing files should be reported in a capped preview");

        assert_eq!(missing_report.total_issue_count, 3);
        assert_eq!(missing_report.issues.len(), 1);
    }

    #[test]
    fn hash_stream_propagates_read_errors_and_length_changes() {
        struct FailingReader {
            bytes: Vec<u8>,
            position: usize,
        }

        impl Read for FailingReader {
            fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
                if self.position >= self.bytes.len() {
                    return Err(io::Error::other("simulated read failure"));
                }

                let remaining = self.bytes.len() - self.position;
                let count = remaining.min(buffer.len());
                buffer[..count].copy_from_slice(&self.bytes[self.position..self.position + count]);
                self.position += count;
                Ok(count)
            }
        }

        let token = CancellationToken::new();
        let mut buffer = vec![0_u8; 4];
        let mut reader = FailingReader {
            bytes: b"1234".to_vec(),
            position: 0,
        };
        let error = hash_stream(&mut reader, 5, &mut buffer, &token, |_| {}, |_| {})
            .expect_err("reader failure should be returned");
        assert!(matches!(error, HashStreamError::Io(_)));

        let mut too_long = io::Cursor::new(b"12345".to_vec());
        let error = hash_stream(&mut too_long, 4, &mut buffer, &token, |_| {}, |_| {})
            .expect_err("oversized file should be rejected");
        assert!(matches!(error, HashStreamError::Changed(_)));

        let mut too_short = io::Cursor::new(b"123".to_vec());
        let error = hash_stream(&mut too_short, 4, &mut buffer, &token, |_| {}, |_| {})
            .expect_err("undersized file should be rejected");
        assert!(matches!(error, HashStreamError::Changed(_)));
    }

    #[test]
    fn issue_classification_covers_permission_and_missing_files() {
        let denied = issue_for_io(
            "secret.bin",
            &io::Error::from(io::ErrorKind::PermissionDenied),
        );
        assert_eq!(denied.kind, DuplicateIssueKind::PermissionDenied);
        assert_eq!(denied.path, "secret.bin");

        let missing = issue_for_io("gone.bin", &io::Error::from(io::ErrorKind::NotFound));
        assert_eq!(missing.kind, DuplicateIssueKind::NotFound);
        assert_eq!(missing.path, "gone.bin");

        let other = issue_for_io("other.bin", &io::Error::other("simulated failure"));
        assert_eq!(other.kind, DuplicateIssueKind::IoError);
    }

    #[test]
    fn progress_callback_can_cancel_before_completion() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        write_file(temp.path(), "first.bin", &vec![3_u8; 8192]);
        write_file(temp.path(), "second.bin", &vec![3_u8; 8192]);
        let entries = vec![entry("first.bin", 8192), entry("second.bin", 8192)];
        let token = Arc::new(CancellationToken::new());
        let callback_token = Arc::clone(&token);
        let snapshots = Arc::new(Mutex::new(Vec::new()));
        let callback_snapshots = Arc::clone(&snapshots);

        let report = detect_duplicates(
            "scan-1",
            temp.path(),
            &entries,
            ScanStatus::Completed,
            &token,
            &options(1024),
            move |progress| {
                callback_snapshots
                    .lock()
                    .expect("progress mutex should not be poisoned")
                    .push(progress.clone());
                if progress.bytes_hashed > 0 {
                    callback_token.cancel();
                }
            },
        )
        .expect("progress cancellation should return a cancelled report");

        assert_eq!(report.status, DuplicateStatus::Cancelled);
        assert_eq!(report.hashed_file_count, 0);
        assert!(report.hashed_bytes > 0);
    }
}
