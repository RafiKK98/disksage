# Tauri permissions and capabilities

DiskSage follows the principle of least privilege for the desktop boundary.

## Current capability

- `src-tauri/capabilities/default.json` applies only to the `main` window.
- The only granted permission set is `core:default`.
- No filesystem, shell, HTTP, dialog, opener, or other plugin permissions are enabled.
- The only registered application command is `get_app_status`, implemented in
  `src-tauri/src/commands/status.rs` and registered in `src-tauri/src/lib.rs`.

Tauri capabilities gate core and plugin permissions. Application commands are a separate
explicit boundary: a command must be registered in `invoke_handler` before the frontend can
call it. Keep that list small and review every addition.

## Rules for future commands

- Register each command explicitly in `invoke_handler`.
- Validate all paths and inputs in Rust. Never treat a frontend-provided path as trusted.
- Do not add a generic filesystem, shell, or process-execution command.
- Add plugin permissions only when the feature requires them, and scope them to the main
  window.
- Keep command handlers thin and put behavior in the feature modules.
- Update this document when the capability or command surface changes.
