use crate::models::{
    ExtensionUsage, FileCategory, FileCategoryUsage, LargestDirectory, LargestFile, ScanEntry,
    ScanEntryKind, StorageAnalysis,
};
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};

pub const MAX_LARGEST_FILES: usize = 100;
pub const MAX_LARGEST_DIRECTORIES: usize = 50;
pub const MAX_TOP_EXTENSIONS: usize = 20;

struct RankedFile(LargestFile);

impl PartialEq for RankedFile {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}

impl Eq for RankedFile {}

impl PartialOrd for RankedFile {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for RankedFile {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .0
            .size_bytes
            .cmp(&self.0.size_bytes)
            .then_with(|| self.0.relative_path.cmp(&other.0.relative_path))
    }
}

struct RankedDirectory(LargestDirectory);

impl PartialEq for RankedDirectory {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}

impl Eq for RankedDirectory {}

impl PartialOrd for RankedDirectory {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for RankedDirectory {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .0
            .total_bytes
            .cmp(&self.0.total_bytes)
            .then_with(|| other.0.file_count.cmp(&self.0.file_count))
            .then_with(|| self.0.relative_path.cmp(&other.0.relative_path))
    }
}

fn normalize_extension(extension: Option<&str>) -> Option<String> {
    extension
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_lowercase)
}

fn categorize_extension(extension: Option<&str>) -> FileCategory {
    let Some(extension) = normalize_extension(extension) else {
        return FileCategory::Other;
    };

    match extension.as_str() {
        "pdf" | "doc" | "docx" | "txt" | "md" | "rtf" | "odt" | "xls" | "xlsx" | "csv" | "ppt"
        | "pptx" | "odp" | "epub" | "tex" | "log" => FileCategory::Documents,
        "jpg" | "jpeg" | "png" | "gif" | "bmp" | "webp" | "svg" | "tif" | "tiff" | "heic"
        | "raw" | "ico" => FileCategory::Images,
        "mp4" | "mkv" | "avi" | "mov" | "wmv" | "webm" | "flv" | "m4v" | "mpg" | "mpeg" | "3gp" => {
            FileCategory::Videos
        }
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "oga" | "m4a" | "wma" | "opus" => {
            FileCategory::Audio
        }
        "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "tgz" | "iso" => {
            FileCategory::Archives
        }
        "rs" | "ts" | "tsx" | "js" | "jsx" | "json" | "html" | "css" | "scss" | "py" | "java"
        | "c" | "cpp" | "h" | "hpp" | "cs" | "go" | "rb" | "php" | "sh" | "ps1" | "bat"
        | "toml" | "yaml" | "yml" | "xml" | "sql" | "lock" => FileCategory::Code,
        "exe" | "dll" | "msi" | "app" | "dmg" | "deb" | "rpm" | "apk" => FileCategory::Applications,
        _ => FileCategory::Other,
    }
}

pub fn analyze_entries(entries: &[ScanEntry]) -> StorageAnalysis {
    let mut directory_count = 0_u64;
    let mut directory_totals: HashMap<String, (u64, u64)> = HashMap::new();

    for entry in entries
        .iter()
        .filter(|entry| entry.kind == ScanEntryKind::Directory)
    {
        directory_count = directory_count.saturating_add(1);
        if entry.relative_path != "." {
            directory_totals
                .entry(entry.relative_path.clone())
                .or_insert((0, 0));
        }
    }

    let mut total_bytes = 0_u64;
    let mut file_count = 0_u64;
    let mut zero_byte_file_count = 0_u64;
    let mut category_totals: HashMap<FileCategory, (u64, u64)> = HashMap::new();
    let mut extension_totals: HashMap<Option<String>, (u64, u64)> = HashMap::new();
    let mut largest_files: BinaryHeap<RankedFile> =
        BinaryHeap::with_capacity(MAX_LARGEST_FILES + 1);

    for entry in entries
        .iter()
        .filter(|entry| entry.kind == ScanEntryKind::File)
    {
        file_count = file_count.saturating_add(1);
        total_bytes = total_bytes.saturating_add(entry.size_bytes);
        if entry.size_bytes == 0 {
            zero_byte_file_count = zero_byte_file_count.saturating_add(1);
        }

        let extension = normalize_extension(entry.extension.as_deref());
        let category = categorize_extension(extension.as_deref());

        let category_total = category_totals.entry(category).or_insert((0, 0));
        category_total.0 = category_total.0.saturating_add(1);
        category_total.1 = category_total.1.saturating_add(entry.size_bytes);

        let extension_total = extension_totals.entry(extension.clone()).or_insert((0, 0));
        extension_total.0 = extension_total.0.saturating_add(1);
        extension_total.1 = extension_total.1.saturating_add(entry.size_bytes);

        let is_candidate = largest_files.len() < MAX_LARGEST_FILES
            || largest_files.peek().is_none_or(|worst| {
                entry.size_bytes > worst.0.size_bytes
                    || (entry.size_bytes == worst.0.size_bytes
                        && entry.relative_path < worst.0.relative_path)
            });
        if is_candidate {
            let candidate = RankedFile(LargestFile {
                relative_path: entry.relative_path.clone(),
                name: entry.name.clone(),
                extension,
                category,
                size_bytes: entry.size_bytes,
                modified_at_ms: entry.modified_at_ms,
            });
            if largest_files.len() < MAX_LARGEST_FILES {
                largest_files.push(candidate);
            } else if let Some(worst) = largest_files.peek()
                && (candidate.0.size_bytes > worst.0.size_bytes
                    || (candidate.0.size_bytes == worst.0.size_bytes
                        && candidate.0.relative_path < worst.0.relative_path))
            {
                largest_files.pop();
                largest_files.push(candidate);
            }
        }

        let mut current_path = entry.relative_path.as_str();
        while let Some((parent, _)) = current_path.rsplit_once('/') {
            if parent.is_empty() {
                break;
            }

            if let Some(directory_total) = directory_totals.get_mut(parent) {
                directory_total.0 = directory_total.0.saturating_add(entry.size_bytes);
                directory_total.1 = directory_total.1.saturating_add(1);
            }
            current_path = parent;
        }
    }

    let mut categories = category_totals
        .into_iter()
        .map(|(category, (file_count, total_bytes))| FileCategoryUsage {
            category,
            file_count,
            total_bytes,
        })
        .collect::<Vec<_>>();
    categories.sort_by(|left, right| {
        right
            .total_bytes
            .cmp(&left.total_bytes)
            .then_with(|| left.category.cmp(&right.category))
    });

    let mut top_extensions = extension_totals
        .into_iter()
        .map(|(extension, (file_count, total_bytes))| ExtensionUsage {
            category: categorize_extension(extension.as_deref()),
            extension,
            file_count,
            total_bytes,
        })
        .collect::<Vec<_>>();
    top_extensions.sort_by(|left, right| {
        right
            .total_bytes
            .cmp(&left.total_bytes)
            .then_with(|| right.file_count.cmp(&left.file_count))
            .then_with(|| {
                left.extension
                    .as_deref()
                    .unwrap_or("")
                    .cmp(right.extension.as_deref().unwrap_or(""))
            })
    });
    top_extensions.truncate(MAX_TOP_EXTENSIONS);

    let mut largest_files = largest_files
        .into_iter()
        .map(|ranked| ranked.0)
        .collect::<Vec<_>>();
    largest_files.sort_by(|left, right| {
        right
            .size_bytes
            .cmp(&left.size_bytes)
            .then_with(|| left.relative_path.cmp(&right.relative_path))
    });
    largest_files.truncate(MAX_LARGEST_FILES);

    let mut directory_heap: BinaryHeap<RankedDirectory> =
        BinaryHeap::with_capacity(MAX_LARGEST_DIRECTORIES + 1);
    for (relative_path, (total_bytes, file_count)) in directory_totals {
        let candidate = RankedDirectory(LargestDirectory {
            relative_path,
            total_bytes,
            file_count,
        });
        if directory_heap.len() < MAX_LARGEST_DIRECTORIES {
            directory_heap.push(candidate);
        } else if let Some(worst) = directory_heap.peek()
            && (candidate.0.total_bytes > worst.0.total_bytes
                || (candidate.0.total_bytes == worst.0.total_bytes
                    && candidate.0.file_count > worst.0.file_count)
                || (candidate.0.total_bytes == worst.0.total_bytes
                    && candidate.0.file_count == worst.0.file_count
                    && candidate.0.relative_path < worst.0.relative_path))
        {
            directory_heap.pop();
            directory_heap.push(candidate);
        }
    }
    let mut largest_directories = directory_heap
        .into_iter()
        .map(|ranked| ranked.0)
        .collect::<Vec<_>>();
    largest_directories.sort_by(|left, right| {
        right
            .total_bytes
            .cmp(&left.total_bytes)
            .then_with(|| right.file_count.cmp(&left.file_count))
            .then_with(|| left.relative_path.cmp(&right.relative_path))
    });
    largest_directories.truncate(MAX_LARGEST_DIRECTORIES);

    StorageAnalysis {
        total_bytes,
        file_count,
        directory_count,
        zero_byte_file_count,
        categories,
        top_extensions,
        largest_files,
        largest_directories,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scanner::{CancellationToken, ScanOptions, scan_directory};
    use std::fs;
    use std::sync::Arc;
    use std::time::Duration;

    fn directory(relative_path: &str) -> ScanEntry {
        let name = relative_path
            .rsplit('/')
            .next()
            .unwrap_or("fixture")
            .to_string();
        ScanEntry {
            relative_path: relative_path.into(),
            absolute_path: format!(r"C:\fixture\{}", relative_path.replace('/', "\\")),
            name,
            kind: ScanEntryKind::Directory,
            extension: None,
            size_bytes: 0,
            modified_at_ms: Some(1_000),
            created_at_ms: None,
        }
    }

    fn file(
        relative_path: &str,
        extension: Option<&str>,
        size_bytes: u64,
        modified_at_ms: Option<i64>,
    ) -> ScanEntry {
        let name = relative_path.rsplit('/').next().unwrap_or(relative_path);
        ScanEntry {
            relative_path: relative_path.into(),
            absolute_path: format!(r"C:\fixture\{}", relative_path.replace('/', "\\")),
            name: name.into(),
            kind: ScanEntryKind::File,
            extension: extension.map(str::to_owned),
            size_bytes,
            modified_at_ms,
            created_at_ms: None,
        }
    }

    #[test]
    fn aggregates_totals_categories_files_and_directories() {
        let entries = vec![
            directory("."),
            directory("media"),
            directory("media/photos"),
            directory("empty"),
            file("root.txt", Some("txt"), 100, Some(1_000)),
            file("media/photo.PNG", Some("PNG"), 600, Some(2_000)),
            file("media/clip.mp4", Some("mp4"), 1_000, Some(3_000)),
            file("media/photos/small.jpg", Some("jpg"), 50, None),
            file("empty-note", None, 10, None),
            file("empty.bin", Some("bin"), 0, None),
        ];

        let analysis = analyze_entries(&entries);

        assert_eq!(analysis.total_bytes, 1_760);
        assert_eq!(analysis.file_count, 6);
        assert_eq!(analysis.directory_count, 4);
        assert_eq!(analysis.zero_byte_file_count, 1);

        assert_eq!(
            analysis.categories,
            vec![
                FileCategoryUsage {
                    category: FileCategory::Videos,
                    file_count: 1,
                    total_bytes: 1_000,
                },
                FileCategoryUsage {
                    category: FileCategory::Images,
                    file_count: 2,
                    total_bytes: 650,
                },
                FileCategoryUsage {
                    category: FileCategory::Documents,
                    file_count: 1,
                    total_bytes: 100,
                },
                FileCategoryUsage {
                    category: FileCategory::Other,
                    file_count: 2,
                    total_bytes: 10,
                },
            ]
        );
        assert_eq!(
            analysis
                .categories
                .iter()
                .map(|category| category.total_bytes)
                .sum::<u64>(),
            analysis.total_bytes
        );

        assert_eq!(
            analysis
                .largest_files
                .iter()
                .map(|file| file.relative_path.as_str())
                .collect::<Vec<_>>(),
            vec![
                "media/clip.mp4",
                "media/photo.PNG",
                "root.txt",
                "media/photos/small.jpg",
                "empty-note",
                "empty.bin",
            ]
        );
        assert_eq!(analysis.largest_files[1].extension.as_deref(), Some("png"));
        assert_eq!(analysis.largest_files[1].category, FileCategory::Images);

        assert_eq!(
            analysis.largest_directories,
            vec![
                LargestDirectory {
                    relative_path: "media".into(),
                    total_bytes: 1_650,
                    file_count: 3,
                },
                LargestDirectory {
                    relative_path: "media/photos".into(),
                    total_bytes: 50,
                    file_count: 1,
                },
                LargestDirectory {
                    relative_path: "empty".into(),
                    total_bytes: 0,
                    file_count: 0,
                },
            ]
        );

        assert_eq!(
            analysis
                .top_extensions
                .iter()
                .map(|usage| (
                    usage.extension.as_deref(),
                    usage.total_bytes,
                    usage.file_count
                ))
                .collect::<Vec<_>>(),
            vec![
                (Some("mp4"), 1_000, 1),
                (Some("png"), 600, 1),
                (Some("txt"), 100, 1),
                (Some("jpg"), 50, 1),
                (None, 10, 1),
                (Some("bin"), 0, 1),
            ]
        );
        assert_eq!(analysis.top_extensions[4].category, FileCategory::Other);
        assert_eq!(analysis.top_extensions[5].category, FileCategory::Other);
    }

    #[test]
    fn categorizes_common_extensions_and_falls_back_safely() {
        let cases = [
            (Some("PDF"), FileCategory::Documents),
            (Some("png"), FileCategory::Images),
            (Some("MP4"), FileCategory::Videos),
            (Some("flac"), FileCategory::Audio),
            (Some("7z"), FileCategory::Archives),
            (Some("RS"), FileCategory::Code),
            (Some("msi"), FileCategory::Applications),
            (Some("unknown-ext"), FileCategory::Other),
            (Some(""), FileCategory::Other),
            (None, FileCategory::Other),
        ];

        for (extension, expected) in cases {
            assert_eq!(categorize_extension(extension), expected);
        }
        assert_eq!(normalize_extension(Some("  TXT  ")).as_deref(), Some("txt"));
        assert_eq!(normalize_extension(Some("   ")), None);
    }

    #[test]
    fn groups_unknown_and_extensionless_files_without_losing_totals() {
        let entries = vec![
            directory("."),
            file("mystery.XYZ", Some("XYZ"), 30, None),
            file("also.xyz", Some("xyz"), 40, None),
            file("README", None, 20, None),
        ];

        let analysis = analyze_entries(&entries);

        assert_eq!(analysis.total_bytes, 90);
        assert_eq!(analysis.file_count, 3);
        assert_eq!(
            analysis.categories,
            vec![FileCategoryUsage {
                category: FileCategory::Other,
                file_count: 3,
                total_bytes: 90,
            }]
        );
        assert_eq!(
            analysis.top_extensions,
            vec![
                ExtensionUsage {
                    extension: Some("xyz".into()),
                    category: FileCategory::Other,
                    file_count: 2,
                    total_bytes: 70,
                },
                ExtensionUsage {
                    extension: None,
                    category: FileCategory::Other,
                    file_count: 1,
                    total_bytes: 20,
                },
            ]
        );
    }

    #[test]
    fn empty_scan_produces_zeroed_analysis() {
        let analysis = analyze_entries(&[directory(".")]);

        assert_eq!(
            analysis,
            StorageAnalysis {
                total_bytes: 0,
                file_count: 0,
                directory_count: 1,
                zero_byte_file_count: 0,
                categories: Vec::new(),
                top_extensions: Vec::new(),
                largest_files: Vec::new(),
                largest_directories: Vec::new(),
            }
        );
        assert_eq!(analyze_entries(&[]), StorageAnalysis::default());
    }

    #[test]
    fn zero_byte_files_remain_visible_with_zero_totals() {
        let entries = vec![
            directory("."),
            directory("notes"),
            file("notes/empty-a.txt", Some("txt"), 0, None),
            file("notes/empty-b.txt", Some("TXT"), 0, None),
        ];

        let analysis = analyze_entries(&entries);

        assert_eq!(analysis.total_bytes, 0);
        assert_eq!(analysis.file_count, 2);
        assert_eq!(analysis.zero_byte_file_count, 2);
        assert_eq!(
            analysis.categories,
            vec![FileCategoryUsage {
                category: FileCategory::Documents,
                file_count: 2,
                total_bytes: 0,
            }]
        );
        assert_eq!(
            analysis.top_extensions,
            vec![ExtensionUsage {
                extension: Some("txt".into()),
                category: FileCategory::Documents,
                file_count: 2,
                total_bytes: 0,
            }]
        );
        assert_eq!(analysis.largest_files.len(), 2);
        assert_eq!(analysis.largest_directories.len(), 1);
        assert_eq!(analysis.largest_directories[0].relative_path, "notes");
        assert_eq!(analysis.largest_directories[0].file_count, 2);
        assert_eq!(analysis.largest_directories[0].total_bytes, 0);
    }

    #[test]
    fn partial_entry_sets_aggregate_only_captured_items() {
        let entries = vec![
            directory("."),
            directory("nested"),
            file("nested/captured.bin", Some("bin"), 128, Some(5_000)),
        ];

        let analysis = analyze_entries(&entries);

        assert_eq!(analysis.total_bytes, 128);
        assert_eq!(analysis.file_count, 1);
        assert_eq!(analysis.directory_count, 2);
        assert_eq!(analysis.largest_files.len(), 1);
        assert_eq!(analysis.largest_directories.len(), 1);
        assert_eq!(analysis.largest_directories[0].total_bytes, 128);
        assert_eq!(analysis.largest_directories[0].file_count, 1);
    }

    #[test]
    fn largest_lists_are_bounded_and_deterministically_sorted() {
        let mut entries = vec![directory(".")];
        for index in 0..55 {
            let directory_path = format!("dir-{index:02}");
            entries.push(directory(&directory_path));
            entries.push(file(
                &format!("{directory_path}/photo-{index:02}.png"),
                Some("png"),
                index + 1,
                Some(index as i64),
            ));
        }
        for index in 0..50 {
            entries.push(file(
                &format!("dir-00/extra-{index:02}.dat"),
                Some("dat"),
                1_000 + index,
                Some(10_000 + index as i64),
            ));
        }

        let analysis = analyze_entries(&entries);

        assert_eq!(analysis.file_count, 105);
        assert_eq!(analysis.directory_count, 56);
        assert_eq!(analysis.largest_files.len(), MAX_LARGEST_FILES);
        assert_eq!(analysis.largest_directories.len(), MAX_LARGEST_DIRECTORIES);
        assert_eq!(analysis.largest_files[0].size_bytes, 1_049);
        assert_eq!(analysis.largest_files[1].size_bytes, 1_048);
        assert_eq!(analysis.largest_directories[0].relative_path, "dir-00");
        assert_eq!(
            analysis.largest_directories[0].total_bytes,
            (1..=1_u64)
                .sum::<u64>()
                .saturating_add((1_000..1_050).sum::<u64>())
        );
        assert_eq!(analysis.largest_directories[0].file_count, 51);

        let images = analysis
            .categories
            .iter()
            .find(|category| category.category == FileCategory::Images)
            .expect("image category should be present");
        assert_eq!(images.file_count, 55);
        assert_eq!(images.total_bytes, (1..=55_u64).sum::<u64>());

        let other = analysis
            .categories
            .iter()
            .find(|category| category.category == FileCategory::Other)
            .expect("other category should be present");
        assert_eq!(other.file_count, 50);
        assert_eq!(other.total_bytes, (1_000..1_050_u64).sum::<u64>());
    }

    #[test]
    fn bounded_largest_lists_keep_lexicographically_first_ties() {
        let mut entries = vec![directory(".")];
        for index in 0..250 {
            let directory_path = format!("dir-{index:03}");
            entries.push(directory(&directory_path));
            entries.push(file(
                &format!("{directory_path}/file-{index:03}.dat"),
                Some("dat"),
                42,
                None,
            ));
        }

        let analysis = analyze_entries(&entries);

        assert_eq!(analysis.file_count, 250);
        assert_eq!(analysis.largest_files.len(), MAX_LARGEST_FILES);
        assert_eq!(
            analysis.largest_files[0].relative_path,
            "dir-000/file-000.dat"
        );
        assert_eq!(
            analysis.largest_files[99].relative_path,
            "dir-099/file-099.dat"
        );
        assert_eq!(analysis.largest_directories.len(), MAX_LARGEST_DIRECTORIES);
        assert_eq!(analysis.largest_directories[0].relative_path, "dir-000");
        assert_eq!(analysis.largest_directories[49].relative_path, "dir-049");
        assert!(
            analysis
                .largest_directories
                .iter()
                .all(|directory| directory.total_bytes == 42 && directory.file_count == 1)
        );
        assert_eq!(
            analysis
                .largest_files
                .iter()
                .map(|file| file.size_bytes)
                .sum::<u64>(),
            4_200
        );
    }

    #[test]
    fn top_extensions_are_bounded_by_byte_usage() {
        let mut entries = vec![directory(".")];
        for index in 0..25 {
            entries.push(file(
                &format!("file-{index:02}.ext{index:02}"),
                Some(&format!("ext{index:02}")),
                (index + 1) as u64,
                None,
            ));
        }

        let analysis = analyze_entries(&entries);

        assert_eq!(analysis.top_extensions.len(), MAX_TOP_EXTENSIONS);
        assert_eq!(
            analysis.top_extensions[0].extension.as_deref(),
            Some("ext24")
        );
        assert_eq!(analysis.top_extensions[0].total_bytes, 25);
        assert_eq!(analysis.top_extensions[19].total_bytes, 6);
        assert_eq!(analysis.categories[0].file_count, 25);
    }

    #[test]
    fn scanned_fixture_directory_matches_known_aggregates() {
        let fixture = tempfile::tempdir().expect("fixture directory should be created");
        fs::create_dir_all(fixture.path().join("docs")).expect("docs directory should be created");
        fs::create_dir_all(fixture.path().join("media"))
            .expect("media directory should be created");
        fs::write(fixture.path().join("README"), b"1234567").expect("README should be written");
        fs::write(fixture.path().join("docs/report.pdf"), b"123456789012")
            .expect("PDF fixture should be written");
        fs::write(fixture.path().join("media/photo.PNG"), vec![7_u8; 300])
            .expect("PNG fixture should be written");
        fs::write(fixture.path().join("media/empty.txt"), b"")
            .expect("empty fixture should be written");

        let result = scan_directory(
            "fixture-scan",
            fixture.path(),
            Arc::new(CancellationToken::new()),
            &ScanOptions {
                worker_count: 2,
                progress_interval: Duration::from_millis(10),
            },
            |_| {},
        )
        .expect("fixture scan should complete");
        let analysis = analyze_entries(&result.entries);

        assert_eq!(result.summary.file_count, 4);
        assert_eq!(result.summary.directory_count, 3);
        assert_eq!(result.summary.total_bytes, 319);
        assert_eq!(analysis.total_bytes, result.summary.total_bytes);
        assert_eq!(analysis.file_count, result.summary.file_count);
        assert_eq!(analysis.directory_count, result.summary.directory_count);
        assert_eq!(analysis.zero_byte_file_count, 1);
        assert_eq!(
            analysis.categories,
            vec![
                FileCategoryUsage {
                    category: FileCategory::Images,
                    file_count: 1,
                    total_bytes: 300,
                },
                FileCategoryUsage {
                    category: FileCategory::Documents,
                    file_count: 2,
                    total_bytes: 12,
                },
                FileCategoryUsage {
                    category: FileCategory::Other,
                    file_count: 1,
                    total_bytes: 7,
                },
            ]
        );
        assert_eq!(
            analysis
                .largest_files
                .iter()
                .map(|file| (file.relative_path.as_str(), file.size_bytes))
                .collect::<Vec<_>>(),
            vec![
                ("media/photo.PNG", 300),
                ("docs/report.pdf", 12),
                ("README", 7),
                ("media/empty.txt", 0),
            ]
        );
        assert_eq!(
            analysis.largest_directories,
            vec![
                LargestDirectory {
                    relative_path: "media".into(),
                    total_bytes: 300,
                    file_count: 2,
                },
                LargestDirectory {
                    relative_path: "docs".into(),
                    total_bytes: 12,
                    file_count: 1,
                },
            ]
        );
    }
}
