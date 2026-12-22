use crate::errors::AppResult;
use crate::models::AppStatus;

#[tauri::command]
pub fn get_app_status() -> AppResult<AppStatus> {
    Ok(AppStatus::current())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_returns_current_status() {
        let status = get_app_status().expect("status command should succeed");

        assert_eq!(status, AppStatus::current());
    }
}
