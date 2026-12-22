# Tauri permissions and capabilities

DiskSage follows the principle of least privilege for the desktop boundary.

## Current capability

- `src-tauri/capabilities/default.json` applies only to the `main` window.
- Granted permission sets: `core:default` and `dialog:allow-open` (required for native folder selection via `@tauri-apps/plugin-dialog`).
- No shell, HTTP, opener, or other plugin permissions are enabled.
- Registered application commands:
  - `get_app_status`: returns environment and metadata status.
  - `start_scan`: initiates a background filesystem scan for a validated root path.
  - `cancel_scan`: requests cancellation of an active scan session.
  - `get_scan_report`: retrieves summary statistics and capped issue previews for a completed, partial, or cancelled scan.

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
