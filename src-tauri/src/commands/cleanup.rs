use crate::errors::{AppError, AppResult};
use crate::models::{
    CancelCleanupResponse, CleanupFinishedEvent, CleanupProgressEvent, CleanupReport,
    CleanupStartResponse, CleanupTarget,
};
use crate::operations::{SystemTrashBackend, execute_cleanup, failed_cleanup_report};
use crate::scanner::ScanRegistry;
use std::panic::{self, AssertUnwindSafe};
use std::thread;
use tauri::{AppHandle, Emitter, State};

pub const CLEANUP_PROGRESS_EVENT: &str = "cleanup-progress";
pub const CLEANUP_FINISHED_EVENT: &str = "cleanup-finished";

#[tauri::command]
pub fn start_cleanup(
    app: AppHandle,
    registry: State<'_, ScanRegistry>,
    scan_id: String,
    targets: Vec<CleanupTarget>,
) -> AppResult<CleanupStartResponse> {
    if scan_id.trim().is_empty() {
        return Err(AppError::invalid_request("A scan identifier is required."));
    }

    let registration = registry
        .begin_cleanup(&scan_id, &targets)
        .map_err(AppError::invalid_request)?;
    let plan = registration.plan;
    let cancellation = registration.cancellation;
    let cleanup_id = plan.cleanup_id.clone();
    let thread_scan_id = plan.scan_id.clone();
    let total_targets = plan.targets.len() as u64;
    let registry_handle = registry.inner().clone();
    let worker_cancellation = cancellation;
    let progress_cleanup_id = cleanup_id.clone();
    let progress_scan_id = thread_scan_id.clone();
    let progress_app = app.clone();
    let finish_app = app;
    let thread_cleanup_id = cleanup_id.clone();

    let spawned = thread::Builder::new()
        .name(format!("disksage-cleanup-{thread_scan_id}"))
        .spawn(move || {
            let progress_callback = move |progress| {
                let payload = CleanupProgressEvent {
                    cleanup_id: progress_cleanup_id.clone(),
                    scan_id: progress_scan_id.clone(),
                    progress,
                };
                let _ = progress_app.emit(CLEANUP_PROGRESS_EVENT, payload);
            };

            let outcome = panic::catch_unwind(AssertUnwindSafe(|| {
                execute_cleanup(
                    &plan,
                    &SystemTrashBackend,
                    &worker_cancellation,
                    progress_callback,
                )
            }));
            let report = match outcome {
                Ok(report) => report,
                Err(_) => failed_cleanup_report(
                    &plan,
                    "Cleanup stopped unexpectedly before all outcomes could be confirmed. Review the selected files before trying again.",
                ),
            };
            let finished_status = report.status;
            let accepted = registry_handle.complete_cleanup(&thread_cleanup_id, report);
            if accepted {
                let _ = finish_app.emit(
                    CLEANUP_FINISHED_EVENT,
                    CleanupFinishedEvent {
                        cleanup_id: thread_cleanup_id,
                        scan_id: thread_scan_id,
                        status: finished_status,
                    },
                );
            }
        });

    match spawned {
        Ok(_) => Ok(CleanupStartResponse {
            cleanup_id,
            scan_id,
            total_targets,
        }),
        Err(error) => {
            registry.abort_cleanup(&cleanup_id);
            Err(AppError::internal(format!(
                "Could not start a cleanup worker: {error}"
            )))
        }
    }
}

#[tauri::command]
pub fn cancel_cleanup(
    registry: State<'_, ScanRegistry>,
    cleanup_id: String,
) -> AppResult<CancelCleanupResponse> {
    if cleanup_id.trim().is_empty() {
        return Err(AppError::invalid_request(
            "A cleanup identifier is required.",
        ));
    }

    let cancellation_requested = registry.cancel_cleanup(&cleanup_id);

    Ok(CancelCleanupResponse {
        cleanup_id,
        cancellation_requested,
    })
}

#[tauri::command]
pub fn get_cleanup_result(
    registry: State<'_, ScanRegistry>,
    cleanup_id: String,
) -> AppResult<CleanupReport> {
    if cleanup_id.trim().is_empty() {
        return Err(AppError::invalid_request(
            "A cleanup identifier is required.",
        ));
    }

    registry
        .get_cleanup_result(&cleanup_id)
        .ok_or_else(|| AppError::invalid_request("The cleanup result is not yet available."))
}
