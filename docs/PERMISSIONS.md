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
  - `start_duplicate_detection`: starts a background duplicate-detection job for an available completed, partial, or cancelled scan session.
  - `cancel_duplicate_detection`: requests cancellation of an active duplicate-detection job.
  - `get_duplicate_report`: retrieves the cached typed duplicate report for a scan session.
  - `start_cleanup`: validates explicitly selected duplicate files against the cached duplicate report and moves them to the operating system trash after the user confirms cleanup.
  - `cancel_cleanup`: requests cancellation of an active cleanup job; already processed files remain in the system trash and unprocessed files are left in place.
  - `get_cleanup_result`: retrieves the typed per-file cleanup result for a scan session.
  - `list_scan_history`: queries persisted scan history with pagination, search filtering, status filtering, and sorting.
  - `get_scan_history_detail`: retrieves the full persisted scan detail, including storage analysis, duplicate report, and cleanup outcomes.
  - `clear_scan_history`: deletes all persisted scan history records.

Duplicate-detection commands operate only on scan entries cached by the scanner and do not
grant any additional filesystem capability.

Cleanup commands are limited to regular duplicate files within a scanned root that are listed
in a completed duplicate report. Rust validates and revalidates every target, path boundary,
file identity, metadata, and retained copy immediately before cleanup; rejects directories,
links, junctions, and reparse points; prevents duplicate concurrent cleanup and last-copy
removal; and accounts for hard links conservatively. Files are moved only to the OS trash or
recycle bin. DiskSage does not expose permanent deletion, does not fall back to permanent
deletion if the OS trash is unavailable, and does not grant any Tauri shell or generic
filesystem permission.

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
