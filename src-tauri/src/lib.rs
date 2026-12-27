pub mod analyzer;
pub mod commands;
pub mod duplicate;
pub mod errors;
pub mod models;
pub mod operations;
pub mod scanner;
pub mod storage;

use tauri::Manager;
use tracing_subscriber::EnvFilter;

fn init_logging() {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("warn,disksage_lib=info"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_writer(std::io::stderr)
        .try_init();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_logging();
    tracing::info!(version = env!("CARGO_PKG_VERSION"), "Starting DiskSage");
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let history_state = storage::HistoryState::initialize(app.handle());
            if let Ok(store) = history_state.store() {
                app.manage(scanner::ScanRegistry::with_store(store));
            } else {
                tracing::warn!("Starting without persistent scan history.");
                app.manage(scanner::ScanRegistry::new());
            }
            app.manage(history_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::status::get_app_status,
            commands::scanner::start_scan,
            commands::scanner::cancel_scan,
            commands::scanner::get_scan_report,
            commands::duplicates::start_duplicate_detection,
            commands::duplicates::cancel_duplicate_detection,
            commands::duplicates::get_duplicate_report,
            commands::cleanup::start_cleanup,
            commands::cleanup::cancel_cleanup,
            commands::cleanup::get_cleanup_result,
            commands::history::list_scan_history,
            commands::history::get_scan_history_detail,
            commands::history::clear_scan_history
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
