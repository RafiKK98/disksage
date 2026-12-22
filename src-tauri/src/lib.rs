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
        .invoke_handler(tauri::generate_handler![commands::status::get_app_status])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
