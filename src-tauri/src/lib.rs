pub mod analyzer;
pub mod commands;
pub mod duplicate;
pub mod errors;
pub mod models;
pub mod operations;
pub mod scanner;
pub mod storage;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(scanner::ScanRegistry::new())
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
            commands::cleanup::get_cleanup_result
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
