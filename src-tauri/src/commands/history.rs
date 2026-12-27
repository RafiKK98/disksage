use crate::commands::validate_identifier;
use crate::errors::{AppError, AppResult};
use crate::models::{
    ClearHistoryResponse, HISTORY_SEARCH_MAX_CHARS, HistoryListQuery, ScanHistoryDetail,
    ScanHistoryPage,
};
use crate::storage::HistoryState;
use tauri::State;

#[tauri::command]
pub async fn list_scan_history(
    state: State<'_, HistoryState>,
    query: HistoryListQuery,
) -> AppResult<ScanHistoryPage> {
    if query.page == 0 || query.page_size == 0 || query.page_size > 100 {
        return Err(AppError::invalid_request(
            "Page number must be >= 1 and page size between 1 and 100.",
        ));
    }
    if query
        .search
        .as_deref()
        .is_some_and(|search| search.chars().count() > HISTORY_SEARCH_MAX_CHARS)
    {
        return Err(AppError::invalid_request(format!(
            "Search text must be at most {HISTORY_SEARCH_MAX_CHARS} characters."
        )));
    }

    let store = state.store().map_err(AppError::from)?;
    tauri::async_runtime::spawn_blocking(move || store.list_history(&query).map_err(AppError::from))
        .await
        .map_err(|e| AppError::internal(format!("History task failed: {e}")))?
}

#[tauri::command]
pub async fn get_scan_history_detail(
    state: State<'_, HistoryState>,
    scan_id: String,
) -> AppResult<ScanHistoryDetail> {
    validate_identifier(&scan_id, "scan identifier")?;

    let store = state.store().map_err(AppError::from)?;
    tauri::async_runtime::spawn_blocking(move || {
        store
            .get_scan_detail(&scan_id)
            .map_err(AppError::from)?
            .ok_or_else(|| {
                AppError::invalid_request("The requested scan history entry was not found.")
            })
    })
    .await
    .map_err(|e| AppError::internal(format!("History detail task failed: {e}")))?
}

#[tauri::command]
pub async fn clear_scan_history(state: State<'_, HistoryState>) -> AppResult<ClearHistoryResponse> {
    let store = state.store().map_err(AppError::from)?;
    tauri::async_runtime::spawn_blocking(move || store.clear_history().map_err(AppError::from))
        .await
        .map_err(|e| AppError::internal(format!("Clear history task failed: {e}")))?
}
