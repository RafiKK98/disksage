# Tauri permissions and capabilities

DiskSage follows the principle of least privilege for the desktop boundary.

## Current capability

- `src-tauri/capabilities/default.json` applies only to the `main` window.
- Granted permissions are the minimum needed by the frontend:
  - `core:event:allow-listen` and `core:event:allow-unlisten` for the progress and completion events used by scan, duplicate-detection, and cleanup providers.
  - `dialog:allow-open` for native folder selection via `@tauri-apps/plugin-dialog`.
- The broad `core:default` permission set is intentionally not granted. No shell, generic filesystem, HTTP, opener, process, window-management, or other plugin permissions are enabled.
- `tauri.conf.json` applies a strict production CSP (and a development CSP for Vite HMR) and enables `freezePrototype`.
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

## Filesystem and storage boundaries

- The folder picker returns a path string only; it does not grant filesystem access to the
  webview. Every scan root is validated in Rust, canonicalized, and checked to be a real
  directory rather than a link or reparse point.
- Traversal stays inside the selected root, normalizes relative paths, and skips symbolic
  links, junctions, reparse points, and unsupported entries with reported issues. It never
  writes to scanned folders.
- SQLite persistence lives under the operating system app data directory
  (`%APPDATA%\com.disksage.desktop\disksage.db` on Windows). The webview cannot choose the
  database path or execute SQL directly; it calls validated history commands.
- Clearing history deletes only stored database records and cascades related rows. It does
  not touch scanned files.
- Cleanup accepts only explicitly selected regular files that are validated against the
  cached duplicate report immediately before moving them. It uses the operating system
  trash/recycle bin only and has no permanent-deletion path.

## Release configuration

- `src-tauri/capabilities/default.json` and `tauri.conf.json` are the authoritative
  capability and security configuration. Re-run the Tauri build after changing either.
- The production CSP allows self-hosted assets and Tauri IPC only; styles allow inline
  styles required by MUI/Emotion. The development CSP additionally permits the local Vite
  dev server and WebSocket for HMR.
- The release profile uses LTO, one codegen unit, optimized code, abort-on-panic, and
  symbol stripping. The Windows bundle targets NSIS with a current-user install and
  WebView2 bootstrapper download.

## Rules for future commands

- Register each command explicitly in `invoke_handler`.
- Validate all paths and inputs in Rust. Never treat a frontend-provided path as trusted.
- Do not add a generic filesystem, shell, or process-execution command.
- Add plugin permissions only when the feature requires them, and scope them to the main
  window.
- Keep command handlers thin and put behavior in the feature modules.
- Update this document when the capability or command surface changes.
