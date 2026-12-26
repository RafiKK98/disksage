use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileCategory {
    Documents,
    Images,
    Videos,
    Audio,
    Archives,
    Code,
    Applications,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileCategoryUsage {
    pub category: FileCategory,
    pub file_count: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionUsage {
    pub extension: Option<String>,
    pub category: FileCategory,
    pub file_count: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LargestFile {
    pub relative_path: String,
    pub name: String,
    pub extension: Option<String>,
    pub category: FileCategory,
    pub size_bytes: u64,
    pub modified_at_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LargestDirectory {
    pub relative_path: String,
    pub total_bytes: u64,
    pub file_count: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageAnalysis {
    pub total_bytes: u64,
    pub file_count: u64,
    pub directory_count: u64,
    pub zero_byte_file_count: u64,
    pub categories: Vec<FileCategoryUsage>,
    pub top_extensions: Vec<ExtensionUsage>,
    pub largest_files: Vec<LargestFile>,
    pub largest_directories: Vec<LargestDirectory>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn storage_analysis_serializes_camel_case_fields_and_snake_case_categories() {
        let analysis = StorageAnalysis {
            total_bytes: 4096,
            file_count: 3,
            directory_count: 2,
            zero_byte_file_count: 1,
            categories: vec![FileCategoryUsage {
                category: FileCategory::Documents,
                file_count: 2,
                total_bytes: 4096,
            }],
            top_extensions: vec![ExtensionUsage {
                extension: Some("pdf".into()),
                category: FileCategory::Documents,
                file_count: 2,
                total_bytes: 4096,
            }],
            largest_files: vec![LargestFile {
                relative_path: "docs/report.pdf".into(),
                name: "report.pdf".into(),
                extension: Some("pdf".into()),
                category: FileCategory::Documents,
                size_bytes: 4096,
                modified_at_ms: Some(1_700_000_000_000),
            }],
            largest_directories: vec![LargestDirectory {
                relative_path: "docs".into(),
                total_bytes: 4096,
                file_count: 2,
            }],
        };

        let serialized = serde_json::to_value(analysis).expect("analysis should serialize");

        assert_eq!(
            serialized,
            json!({
                "totalBytes": 4096,
                "fileCount": 3,
                "directoryCount": 2,
                "zeroByteFileCount": 1,
                "categories": [{
                    "category": "documents",
                    "fileCount": 2,
                    "totalBytes": 4096
                }],
                "topExtensions": [{
                    "extension": "pdf",
                    "category": "documents",
                    "fileCount": 2,
                    "totalBytes": 4096
                }],
                "largestFiles": [{
                    "relativePath": "docs/report.pdf",
                    "name": "report.pdf",
                    "extension": "pdf",
                    "category": "documents",
                    "sizeBytes": 4096,
                    "modifiedAtMs": 1_700_000_000_000_i64
                }],
                "largestDirectories": [{
                    "relativePath": "docs",
                    "totalBytes": 4096,
                    "fileCount": 2
                }]
            })
        );
    }

    #[test]
    fn extension_usage_serializes_extensionless_group_as_null() {
        let usage = ExtensionUsage {
            extension: None,
            category: FileCategory::Other,
            file_count: 1,
            total_bytes: 0,
        };

        let serialized = serde_json::to_value(usage).expect("extension usage should serialize");

        assert_eq!(
            serialized,
            json!({
                "extension": null,
                "category": "other",
                "fileCount": 1,
                "totalBytes": 0
            })
        );
    }
}
