use crate::duplicate::{DuplicateOptions, detect_duplicates, failed_duplicate_report};
use crate::errors::{AppError, AppResult};
use crate::models::{
    CancelDuplicateResponse, DuplicateFinishedEvent, DuplicateProgressEvent, DuplicateReport,
    DuplicateStartResponse,
};
use crate::scanner::{DuplicateStartError, ScanRegistry};
use std::panic::{self, AssertUnwindSafe};
use std::path::Path;
use std::thread;
use tauri::{AppHandle, Emitter, State};

pub const DUPLICATE_PROGRESS_EVENT: &str = "duplicate-progress";
pub const DUPLICATE_FINISHED_EVENT: &str = "duplicate-finished";

#[tauri::command]
pub fn start_duplicate_detection(
    app: AppHandle,
    registry: State<'_, ScanRegistry>,
    scan_id: String,
) -> AppResult<DuplicateStartResponse> {
    if scan_id.trim().is_empty() {
        return Err(AppError::invalid_request("A scan identifier is required."));
    }

    let (result, cancellation) = match registry.begin_duplicate_detection(&scan_id) {
        Ok(started) => started,
        Err(DuplicateStartError::CleanupInProgress) => {
            return Err(AppError::invalid_request(
                "A cleanup is currently running for this scan. Wait for it to finish before scanning for duplicates again.",
            ));
        }
        Err(DuplicateStartError::Unavailable) => {
            return Err(AppError::invalid_request(
                "Duplicate detection requires an available, successful scan.",
            ));
        }
    };
    let scan_status = result.summary.status;
    let registry_handle = registry.inner().clone();
    let thread_scan_id = scan_id.clone();
    let progress_scan_id = scan_id.clone();
    let progress_app = app.clone();
    let finish_app = app;
    let worker_cancellation = cancellation.clone();

    let spawned = thread::Builder::new()
        .name(format!("disksage-duplicates-{scan_id}"))
        .spawn(move || {
            let progress_callback = move |progress| {
                let payload = DuplicateProgressEvent {
                    scan_id: progress_scan_id.clone(),
                    progress,
                };
                let _ = progress_app.emit(DUPLICATE_PROGRESS_EVENT, payload);
            };

            let outcome = panic::catch_unwind(AssertUnwindSafe(|| {
                detect_duplicates(
                    &thread_scan_id,
                    Path::new(&result.summary.root),
                    &result.entries,
                    scan_status,
                    &worker_cancellation,
                    &DuplicateOptions::default(),
                    progress_callback,
                )
            }));
            let report = match outcome {
                Ok(Ok(report)) => report,
                Ok(Err(error)) => {
                    failed_duplicate_report(thread_scan_id.clone(), scan_status, error.to_string())
                }
                Err(_) => failed_duplicate_report(
                    thread_scan_id.clone(),
                    scan_status,
                    "Duplicate detection stopped unexpectedly.",
                ),
            };
            let finished_status = report.status;
            let accepted = registry_handle.complete_duplicate_detection(
                &thread_scan_id,
                &worker_cancellation,
                report,
            );
            if accepted {
                let _ = finish_app.emit(
                    DUPLICATE_FINISHED_EVENT,
                    DuplicateFinishedEvent {
                        scan_id: thread_scan_id,
                        status: finished_status,
                    },
                );
            }
        });

    match spawned {
        Ok(_) => Ok(DuplicateStartResponse { scan_id }),
        Err(error) => {
            registry.abort_duplicate_detection(&scan_id, &cancellation);
            Err(AppError::internal(format!(
                "Could not start a duplicate detection worker: {error}"
            )))
        }
    }
}

#[tauri::command]
pub fn cancel_duplicate_detection(
    registry: State<'_, ScanRegistry>,
    scan_id: String,
) -> AppResult<CancelDuplicateResponse> {
    if scan_id.trim().is_empty() {
        return Err(AppError::invalid_request("A scan identifier is required."));
    }

    let cancellation_requested = registry.cancel_duplicate_detection(&scan_id);

    Ok(CancelDuplicateResponse {
        scan_id,
        cancellation_requested,
    })
}

#[tauri::command]
pub fn get_duplicate_report(
    registry: State<'_, ScanRegistry>,
    scan_id: String,
) -> AppResult<DuplicateReport> {
    if scan_id.trim().is_empty() {
        return Err(AppError::invalid_request("A scan identifier is required."));
    }

    registry
        .get_duplicate_report(&scan_id)
        .ok_or_else(|| AppError::invalid_request("The duplicate result is not yet available."))
}
