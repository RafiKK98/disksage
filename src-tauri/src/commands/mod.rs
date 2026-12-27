pub mod cleanup;
pub mod duplicates;
pub mod history;
pub mod scanner;
pub mod status;

pub use status::get_app_status;

use crate::errors::{AppError, AppResult};

pub const MAX_IDENTIFIER_CHARS: usize = 128;
pub const MAX_ROOT_PATH_CHARS: usize = 32_767;
pub const MAX_SEARCH_CHARS: usize = 256;

pub(crate) fn validate_identifier(value: &str, label: &str) -> AppResult<()> {
    if value.trim().is_empty() {
        return Err(AppError::invalid_request(format!("A {label} is required.")));
    }
    if value.chars().count() > MAX_IDENTIFIER_CHARS {
        return Err(AppError::invalid_request(format!(
            "The {label} is too long."
        )));
    }
    if value.chars().any(char::is_control) {
        return Err(AppError::invalid_request(format!(
            "The {label} contains unsupported characters."
        )));
    }
    Ok(())
}

pub(crate) fn validate_root_input(root: &str) -> AppResult<()> {
    if root.is_empty() {
        return Err(AppError::invalid_request("A folder path is required."));
    }
    if root.chars().count() > MAX_ROOT_PATH_CHARS {
        return Err(AppError::invalid_request("The folder path is too long."));
    }
    if root.contains('\0') {
        return Err(AppError::invalid_request(
            "The folder path contains unsupported characters.",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_identifier_bounds_and_control_characters() {
        assert!(validate_identifier("scan-1", "scan identifier").is_ok());
        assert!(validate_identifier("  ", "scan identifier").is_err());
        assert!(
            validate_identifier(&"a".repeat(MAX_IDENTIFIER_CHARS + 1), "scan identifier").is_err()
        );
        assert!(validate_identifier("scan-1\n", "scan identifier").is_err());
    }

    #[test]
    fn validates_root_length_and_nul_bytes() {
        assert!(validate_root_input(r"C:\fixture").is_ok());
        assert!(validate_root_input("").is_err());
        assert!(validate_root_input("bad\0path").is_err());
        assert!(validate_root_input(&"a".repeat(MAX_ROOT_PATH_CHARS + 1)).is_err());
    }
}
