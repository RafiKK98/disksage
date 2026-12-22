use crate::models::{ScanEntry, ScanEntryKind, ScanIssue, ScanIssueKind};
use crate::scanner::cancellation::CancellationToken;
use crate::scanner::error::ScanError;
use std::fs::{self, FileType, Metadata};
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

pub(crate) enum TraversalItem {
    Entry {
        entry: ScanEntry,
        child_directory: Option<PathBuf>,
    },
    Issue(ScanIssue),
}

pub fn validate_root(root: &Path) -> Result<PathBuf, ScanError> {
    if root.as_os_str().is_empty() {
        return Err(ScanError::EmptyRoot);
    }

    let metadata = fs::symlink_metadata(root).map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => ScanError::RootNotFound {
            path: root.to_path_buf(),
        },
        io::ErrorKind::PermissionDenied => ScanError::RootUnavailable {
            path: root.to_path_buf(),
            message: "Permission denied.".into(),
        },
        _ => ScanError::RootUnavailable {
            path: root.to_path_buf(),
            message: error.to_string(),
        },
    })?;

    if is_link_like(&metadata.file_type(), &metadata) {
        return Err(ScanError::RootIsSymlink {
            path: root.to_path_buf(),
        });
    }

    if !metadata.is_dir() {
        return Err(ScanError::RootNotDirectory {
            path: root.to_path_buf(),
        });
    }

    fs::canonicalize(root).map_err(|error| ScanError::CanonicalizeRoot {
        path: root.to_path_buf(),
        message: error.to_string(),
    })
}

pub fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy();

    #[cfg(windows)]
    {
        if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{rest}");
        }

        if let Some(rest) = text.strip_prefix(r"\\?\") {
            return rest.to_string();
        }
    }

    text.into_owned()
}

pub(crate) fn relative_path_within_root(root: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    let mut parts = Vec::new();

    for component in relative.components() {
        match component {
            Component::Normal(part) => parts.push(part.to_string_lossy().into_owned()),
            _ => return None,
        }
    }

    if parts.is_empty() {
        Some(".".into())
    } else {
        Some(parts.join("/"))
    }
}

pub(crate) fn system_time_to_ms(time: SystemTime) -> Option<i64> {
    time.duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|duration| i64::try_from(duration.as_millis()).ok())
}

pub(crate) fn is_link_like(file_type: &FileType, metadata: &Metadata) -> bool {
    let symlink = file_type.is_symlink() || metadata.file_type().is_symlink();

    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;

        symlink || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }

    #[cfg(not(windows))]
    {
        symlink
    }
}

pub(crate) fn classify_io_error(error: &io::Error) -> ScanIssueKind {
    match error.kind() {
        io::ErrorKind::PermissionDenied => ScanIssueKind::PermissionDenied,
        io::ErrorKind::NotFound => ScanIssueKind::NotFound,
        _ => ScanIssueKind::IoError,
    }
}

fn issue_for_io(path: &str, error: &io::Error) -> ScanIssue {
    let kind = classify_io_error(error);
    let message = match kind {
        ScanIssueKind::PermissionDenied => {
            format!("Permission denied while reading this entry ({error}).")
        }
        ScanIssueKind::NotFound => "The entry disappeared during the scan.".into(),
        _ => format!("Filesystem error while reading this entry: {error}"),
    };

    ScanIssue {
        kind,
        path: path.to_string(),
        message,
    }
}

fn symlink_issue(path: &str) -> ScanIssue {
    ScanIssue {
        kind: ScanIssueKind::SymlinkSkipped,
        path: path.to_string(),
        message: "Symbolic link or reparse point was skipped.".into(),
    }
}

fn unsupported_issue(path: &str) -> ScanIssue {
    ScanIssue {
        kind: ScanIssueKind::UnsupportedEntry,
        path: path.to_string(),
        message: "Unsupported filesystem entry was skipped.".into(),
    }
}

fn boundary_issue(path: &str) -> ScanIssue {
    ScanIssue {
        kind: ScanIssueKind::BoundaryViolation,
        path: path.to_string(),
        message: "Skipped an entry outside the selected root directory.".into(),
    }
}

pub(crate) fn directory_entry(
    path: &Path,
    metadata: &Metadata,
    relative_path: String,
) -> ScanEntry {
    make_entry(
        path,
        metadata,
        relative_path,
        ScanEntryKind::Directory,
        None,
    )
}

pub(crate) fn file_entry(path: &Path, metadata: &Metadata, relative_path: String) -> ScanEntry {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_owned);

    make_entry(
        path,
        metadata,
        relative_path,
        ScanEntryKind::File,
        extension,
    )
}

fn make_entry(
    path: &Path,
    metadata: &Metadata,
    relative_path: String,
    kind: ScanEntryKind,
    extension: Option<String>,
) -> ScanEntry {
    let absolute_path = display_path(path);
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| absolute_path.clone());
    let size_bytes = match kind {
        ScanEntryKind::File => metadata.len(),
        ScanEntryKind::Directory => 0,
    };

    ScanEntry {
        relative_path,
        absolute_path,
        name,
        kind,
        extension,
        size_bytes,
        modified_at_ms: metadata.modified().ok().and_then(system_time_to_ms),
        created_at_ms: metadata.created().ok().and_then(system_time_to_ms),
    }
}

pub(crate) fn read_directory<F>(
    directory: &Path,
    root: &Path,
    cancellation: &CancellationToken,
    mut on_item: F,
) where
    F: FnMut(TraversalItem),
{
    if cancellation.is_cancelled() {
        return;
    }

    let Some(directory_relative) = relative_path_within_root(root, directory) else {
        on_item(TraversalItem::Issue(boundary_issue(&display_path(
            directory,
        ))));
        return;
    };

    let directory_metadata = match fs::symlink_metadata(directory) {
        Ok(metadata) => metadata,
        Err(error) => {
            on_item(TraversalItem::Issue(issue_for_io(
                &directory_relative,
                &error,
            )));
            return;
        }
    };

    if is_link_like(&directory_metadata.file_type(), &directory_metadata) {
        on_item(TraversalItem::Issue(symlink_issue(&directory_relative)));
        return;
    }

    if !directory_metadata.is_dir() {
        on_item(TraversalItem::Issue(ScanIssue {
            kind: ScanIssueKind::NotFound,
            path: directory_relative,
            message: "The directory disappeared during the scan.".into(),
        }));
        return;
    }

    let reader = match fs::read_dir(directory) {
        Ok(reader) => reader,
        Err(error) => {
            on_item(TraversalItem::Issue(issue_for_io(
                &directory_relative,
                &error,
            )));
            return;
        }
    };

    for item in reader {
        if cancellation.is_cancelled() {
            return;
        }

        let entry = match item {
            Ok(entry) => entry,
            Err(error) => {
                on_item(TraversalItem::Issue(issue_for_io(
                    &directory_relative,
                    &error,
                )));
                continue;
            }
        };

        let path = entry.path();
        let Some(relative_path) = relative_path_within_root(root, &path) else {
            on_item(TraversalItem::Issue(boundary_issue(&display_path(&path))));
            continue;
        };

        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(error) => {
                on_item(TraversalItem::Issue(issue_for_io(&relative_path, &error)));
                continue;
            }
        };

        if file_type.is_symlink() {
            on_item(TraversalItem::Issue(symlink_issue(&relative_path)));
            continue;
        }

        let metadata = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) => {
                on_item(TraversalItem::Issue(issue_for_io(&relative_path, &error)));
                continue;
            }
        };

        if is_link_like(&file_type, &metadata) {
            on_item(TraversalItem::Issue(symlink_issue(&relative_path)));
            continue;
        }

        if metadata.is_dir() {
            on_item(TraversalItem::Entry {
                entry: directory_entry(&path, &metadata, relative_path),
                child_directory: Some(path),
            });
        } else if metadata.is_file() {
            on_item(TraversalItem::Entry {
                entry: file_entry(&path, &metadata, relative_path),
                child_directory: None,
            });
        } else {
            on_item(TraversalItem::Issue(unsupported_issue(&relative_path)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scanner::test_support::{create_directory_link, remove_directory_link};
    use std::io::ErrorKind;

    #[test]
    fn relative_paths_stay_inside_the_root() {
        let root = Path::new("fixture").join("root");

        assert_eq!(relative_path_within_root(&root, &root), Some(".".into()));
        assert_eq!(
            relative_path_within_root(&root, &root.join("nested").join("file.txt")),
            Some("nested/file.txt".into())
        );
        assert_eq!(
            relative_path_within_root(&root, &root.join("..").join("outside.txt")),
            None
        );
        assert_eq!(
            relative_path_within_root(
                &root,
                &Path::new("fixture").join("root-other").join("file.txt")
            ),
            None
        );
    }

    #[test]
    fn validate_root_rejects_invalid_candidates() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let file_path = temp.path().join("file.txt");
        fs::write(&file_path, b"data").expect("fixture file should be written");

        assert_eq!(validate_root(Path::new("")), Err(ScanError::EmptyRoot));
        assert_eq!(
            validate_root(&temp.path().join("missing")),
            Err(ScanError::RootNotFound {
                path: temp.path().join("missing"),
            })
        );
        assert_eq!(
            validate_root(&file_path),
            Err(ScanError::RootNotDirectory { path: file_path })
        );

        let canonical = validate_root(temp.path()).expect("directory root should validate");
        assert!(canonical.is_dir());
    }

    #[test]
    fn validate_root_rejects_directory_links() {
        let temp = tempfile::tempdir().expect("temp directory should be created");
        let target = temp.path().join("target");
        let link = temp.path().join("link");
        fs::create_dir(&target).expect("target directory should be created");

        if create_directory_link(&link, &target).is_err() {
            eprintln!("Skipping directory link validation test on this platform.");
            return;
        }

        let result = validate_root(&link);

        let _ = remove_directory_link(&link);

        assert_eq!(result, Err(ScanError::RootIsSymlink { path: link }));
    }

    #[test]
    fn io_errors_are_classified_without_losing_details() {
        assert_eq!(
            classify_io_error(&io::Error::from(ErrorKind::PermissionDenied)),
            ScanIssueKind::PermissionDenied
        );
        assert_eq!(
            classify_io_error(&io::Error::from(ErrorKind::NotFound)),
            ScanIssueKind::NotFound
        );
        assert_eq!(
            classify_io_error(&io::Error::from(ErrorKind::Other)),
            ScanIssueKind::IoError
        );

        let issue = issue_for_io("private", &io::Error::from(ErrorKind::PermissionDenied));
        assert_eq!(issue.kind, ScanIssueKind::PermissionDenied);
        assert_eq!(issue.path, "private");
        assert!(issue.is_error());
        assert!(issue.message.contains("Permission denied"));
    }
}
