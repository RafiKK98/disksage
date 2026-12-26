mod cancellation;
mod error;
pub mod orchestrator;
mod session;
mod traversal;

#[cfg(test)]
pub(crate) mod test_support;

pub use cancellation::CancellationToken;
pub use error::ScanError;
pub use orchestrator::{ScanOptions, failed_result, scan_directory};
pub use session::{DuplicateStartError, ScanRegistry};
pub use traversal::{display_path, validate_root};

pub(crate) use traversal::{is_link_like, system_time_to_ms};
