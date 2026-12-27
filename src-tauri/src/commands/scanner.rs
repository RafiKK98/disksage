use crate::analyzer::analyze_entries;
use crate::commands::validate_identifier;
use crate::commands::validate_root_input;
use crate::errors::{AppError, AppResult};
use crate::models::{
    CancelScanResponse, SCAN_REPORT_ISSUE_LIMIT, ScanFinishedEvent, ScanProgress,
    ScanProgressEvent, ScanReport, ScanStartResponse,
};
use crate::scanner::display_path;
use crate::scanner::{ScanOptions, ScanRegistry, failed_result, scan_directory, validate_root};
use std::panic::{self, AssertUnwindSafe};
use std::path::Path;
use std::sync::Arc;
use std::thread;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};

pub const SCAN_PROGRESS_EVENT: &str = "scan-progress";
pub const SCAN_FINISHED_EVENT: &str = "scan-finished";
pub const REPORT_ISSUE_LIMIT: usize = SCAN_REPORT_ISSUE_LIMIT;

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|duration| i64::try_from(duration.as_millis()).ok())
        .unwrap_or(0)
}

#[tauri::command]
pub fn start_scan(
    app: AppHandle,
    registry: State<'_, ScanRegistry>,
    root: String,
) -> AppResult<ScanStartResponse> {
    validate_root_input(&root)?;
    let canonical_root = validate_root(Path::new(&root))?;
    let display_root = display_path(&canonical_root);
    let (scan_id, cancellation) = registry.create_session();
    let registry_handle = registry.inner().clone();
    let thread_scan_id = scan_id.clone();
    let thread_display_root = display_root;
    let progress_app = app.clone();
    let finish_app = app;
    let started_at_ms = now_ms();
    let started = Instant::now();

    let spawned = thread::Builder::new()
        .name(format!("disksage-scan-{scan_id}"))
        .spawn(move || {
            let progress_scan_id = thread_scan_id.clone();
            let progress_callback = move |progress: ScanProgress| {
                let payload = ScanProgressEvent {
                    scan_id: progress_scan_id.clone(),
                    progress,
                };
                if let Err(error) = progress_app.emit(SCAN_PROGRESS_EVENT, payload) {
                    tracing::debug!(error = %error, "Failed to emit scan progress event.");
                }
            };

            let outcome = panic::catch_unwind(AssertUnwindSafe(|| {
                scan_directory(
                    thread_scan_id.clone(),
                    &canonical_root,
                    Arc::clone(&cancellation),
                    &ScanOptions::default(),
                    progress_callback,
                )
            }));
            let duration_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            let result = match outcome {
                Ok(Ok(result)) => result,
                Ok(Err(error)) => failed_result(
                    thread_scan_id.clone(),
                    thread_display_root,
                    error.to_string(),
                    started_at_ms,
                    duration_ms,
                ),
                Err(_) => {
                    tracing::error!(scan_id = %thread_scan_id, "Scan worker panicked.");
                    failed_result(
                        thread_scan_id.clone(),
                        thread_display_root,
                        "The scan stopped unexpectedly.".into(),
                        started_at_ms,
                        duration_ms,
                    )
                }
            };
            let status = result.summary.status;
            let analysis = analyze_entries(&result.entries);

            let (_, persistence_warning) =
                registry_handle.finish_session(&thread_scan_id, result, analysis);
            if let Err(error) = finish_app.emit(
                SCAN_FINISHED_EVENT,
                ScanFinishedEvent {
                    scan_id: thread_scan_id,
                    status,
                    persistence_warning,
                },
            ) {
                tracing::warn!(error = %error, "Failed to emit scan completion event.");
            }
        });

    match spawned {
        Ok(_) => Ok(ScanStartResponse { scan_id }),
        Err(error) => {
            registry.abort_session(&scan_id);
            Err(AppError::internal(format!(
                "Could not start a scan worker: {error}"
            )))
        }
    }
}

#[tauri::command]
pub fn cancel_scan(
    registry: State<'_, ScanRegistry>,
    scan_id: String,
) -> AppResult<CancelScanResponse> {
    validate_identifier(&scan_id, "scan identifier")?;

    let cancellation_requested = registry.cancel(&scan_id);

    Ok(CancelScanResponse {
        scan_id,
        cancellation_requested,
    })
}

#[tauri::command]
pub fn get_scan_report(
    registry: State<'_, ScanRegistry>,
    scan_id: String,
) -> AppResult<ScanReport> {
    validate_identifier(&scan_id, "scan identifier")?;

    registry
        .get_report(&scan_id, REPORT_ISSUE_LIMIT)
        .ok_or_else(|| AppError::invalid_request("The scan result is no longer available."))
}
