# DiskSage Troubleshooting and Diagnostics

DiskSage is designed to fail visibly rather than silently corrupt data or overstate success.
This guide explains common messages, safe recovery steps, and how to collect diagnostics.

## Quick diagnostics

1. Check the backend status panel on **Overview**. **Connected** plus a version means the Rust
   command bridge responded; **Unavailable** gives the backend error and a **Retry** action.
2. Note the exact status chip/message (**Partial**, **Cancelled**, **Failed**, or a cleanup
   per-file reason) and whether a persistence or refresh warning is shown.
3. Check available disk space and permissions for both the scanned folder and
   `%APPDATA%\com.disksage.desktop` (history database).
4. Collect stderr logs with `RUST_LOG=info` (or `debug` for more detail) as described in
   [Collecting logs](#collecting-logs).
5. If reporting a problem, include the DiskSage version, Windows version, reproduction steps,
   the on-screen message, and redacted log lines. Folder paths can contain private names;
   redact them before sharing.

## Installer warnings

- **Windows SmartScreen / unknown publisher**: the 0.1.0 NSIS installer is not code-signed.
  Verify the installer SHA-256 and source before choosing **More info > Run anyway**. Signed
  releases require a trusted code-signing certificate in the release process.
- **Installer cannot proceed / WebView2 download fails**: DiskSage uses the Microsoft Edge
  WebView2 bootstrapper when the runtime is missing. Install WebView2 Runtime manually from
  Microsoft, or install on a machine where it is already available, then re-run the installer.
- **Install scope**: the Windows package installs per-user under `%LOCALAPPDATA%\DiskSage` and
  does not require administrator privileges. Removing/reinstalling does not delete
  `%APPDATA%\com.disksage.desktop\disksage.db`.

## Application startup

### Window is blank, white, or does not open

- Confirm Microsoft Edge WebView2 Runtime is installed and current.
- Launch from an elevated or normal account consistently; check whether security software
  blocks WebView2 child processes.
- Collect stderr logs using the release executable and `RUST_LOG=info`.
- Verify the installed executable exists at `%LOCALAPPDATA%\DiskSage\disksage.exe` and reinstall
  if files are missing or damaged.

### "Connected" does not appear

The status panel calls `get_app_status` in Rust. If it shows **Unavailable**, read the message
and choose **Retry**. If the error persists, restart the app and collect logs. A failed history
store does not prevent `get_app_status` from working; those failures are reported separately.

## Scanning

### "Choose folder" or "Start scan" is disabled

- Choose a real local directory you can access. Link/junction/reparse-point roots are rejected
  with an error explaining the root is not a supported directory.
- While a scan is running, folder selection and starting another scan are disabled to keep one
  active scan session. Cancel the active scan or wait for completion.

### Scan completes as Partial

Partial means traversal completed but some entries produced errors (for example permission
denied, disappeared during the scan, unsupported entry, or a skipped link/reparse point).
Counts and analysis include only entries that were actually captured. The issue list shows up
to 50 previews plus a total count. Common recovery:

- Use an account that can read the folder, or scan a subfolder you control.
- Avoid system/protected folders unless you intentionally accept permission errors.
- Files that vanished or changed during scanning are not data loss caused by DiskSage;
  DiskSage only reads during scans. Re-run the scan after activity settles.

### Scan is Cancelled or Failed

- **Cancelled** is user-requested. Already captured entries may still be analyzed, and history
  records the cancelled summary. Start another scan when ready.
- **Failed** means the scan could not produce a valid result (for example the root disappeared,
  was not a directory, or a worker failed). Read the failure message, confirm the folder still
  exists/is accessible, and scan again.
- If a worker stops unexpectedly, DiskSage reports the failure rather than presenting a
  completed scan. Collect logs and retry; repeat failures warrant a bug report.

### Long scans and responsiveness

Scanning runs in Rust background workers and progress events are throttled (about every
100 ms) so the UI remains responsive. Progress may appear in bursts on fast local storage.
**Cancel scan** is honoured cooperatively: workers stop before processing more entries, so
cancellation can lag briefly while an in-progress filesystem call finishes. A cancellation
notice explains that work is finishing. No scanned file is modified.

## Duplicate detection

### No duplicate groups are found

- Detection matches exact byte content; same name or similar size is not enough.
- Zero-byte files and hard-link-only groups are intentionally not presented as reclaimable
  duplicates. Files with only hard links share one physical copy.
- Candidates are grouped by exact size first, then confirmed with streaming BLAKE3 hashes.
  Files that change or disappear during hashing are reported as issues.
- Truncated reports show totals and truncation labels; check the summary rather than assuming
  the visible group list is everything.

### Detection hanging on large files or many candidates

Hashing runs chunked streaming I/O (64 KiB chunks) and emits throttled progress. Use **Cancel
detection**; it stops before hashing more data and reports cancellation. Large candidate sets
still require reading candidate files, so duration depends on disk speed and file count.

### Changed, missing, or skipped duplicate issues

`changed` means the file's identity, size, or metadata changed during detection, so the result
was discarded to avoid a false duplicate. `not_found` means it disappeared. `permission_denied`
and `io_error` describe read failures. Resolution: avoid editing files during detection and
re-run detection/scan; fix permissions for unreadable files.

## Cleanup

### Why is a file marked Retained / Kept copy and not selectable?

DiskSage requires at least one unchanged copy in each duplicate group to remain. The final
selected/selectable copy in a group is protected. Select a different copy, or leave the group
alone. Selection summaries account for hard links and can differ from simply summing file
sizes.

### Cleanup does not start or says the selection is too large

- Cleanup requires an explicit selection and the **Review cleanup** confirmation dialog. There
  is no implicit "delete all".
- A single cleanup run accepts at most 500 targets. Clear or reduce selection and run again.
- If the cached duplicate report was refreshed or changed, selection is cleared to prevent
  acting on stale paths. Re-select from the current report.

### Cleanup finished as partial/cancelled/failed

DiskSage never claims full success if any selected file failed or was skipped. Per-file rows
show the outcome and one of these reasons:

| Reason                          | Meaning and recovery                                                                                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid_path` / `outside_root` | Target path was invalid or no longer inside the scanned root. Re-scan and re-select.                                                                 |
| `missing`                       | The file disappeared before cleanup reached it. Refresh reports and re-select.                                                                       |
| `changed`                       | Identity, size, metadata, or contents no longer matched the cached scan/duplicate baseline. Re-scan before cleaning up.                              |
| `permission_denied`             | Windows denied access. Close programs using the file, check permissions, retry.                                                                      |
| `unsupported_entry`             | Entry is not a supported regular file (directory, link/reparse point, etc.). DiskSage refuses to move it.                                            |
| `keeper_unavailable`            | The retained unchanged copy is missing/changed; DiskSage refuses to remove the last copy. Re-scan.                                                   |
| `trash_unavailable`             | The OS Recycle Bin/trash backend could not be used. DiskSage does not fall back to permanent deletion. Restore Recycle Bin availability, then retry. |
| `trash_failed`                  | The OS trash operation reported failure or the source was still present afterward. Check Recycle Bin and file state, then retry.                     |
| `io_error`                      | Filesystem error while validating or moving. Check drive health/availability and retry.                                                              |
| `cancelled`                     | Cancellation stopped before this target was processed. Nothing was moved for this row.                                                               |

Already-trashed files are reported as trashed and remain in the OS Recycle Bin even if a later
target fails or if you cancel. They are not rolled back automatically. Refresh warnings mean the
cached reports could not reload after confirmed trash operations; use **Refresh** on
duplicates or re-scan, and trust only the per-file confirmed outcomes shown.

To recover a mistakenly trashed file, restore it from the Windows Recycle Bin. DiskSage has no
permanent-delete action.

## History and persistence

### "Scan history is unavailable" or a persistence warning

Scans and cleanup still work in memory when SQLite initialization fails, but results cannot be
stored or listed. A warning appears alongside the scan/duplicate/cleanup result. Common causes:

- `%APPDATA%\com.disksage.desktop` is not writable or does not have free space.
- `disksage.db` or a WAL/SHM sidecar is locked, corrupted, or blocked by security software.
- The app data directory cannot be resolved by the OS.

Recovery: close DiskSage, ensure the app data folder is writable and antivirus is not blocking
the database, and relaunch. If the database is corrupt and you accept losing stored history,
follow [Reset local history](#reset-local-history). Clearing history from the UI only removes
stored records and never touches scanned files.

### History detail fails to load or shows an error

The detail pane has a **Retry** button. If the record disappeared because history was cleared
or another operation changed it, go **Back to history** and refresh. Multiple scans loaded
quickly are guarded so a stale detail response cannot replace the currently selected scan.

### Reset local history

This removes stored scan history only. It does not delete scanned files or empty the Recycle
Bin.

1. Close DiskSage completely.
2. In `%APPDATA%\com.disksage.desktop`, rename or delete `disksage.db`, `disksage.db-wal`, and
   `disksage.db-shm` if present. Keeping a renamed backup allows later inspection.
3. Relaunch DiskSage. A fresh database is created with the current schema version and automatic
   migrations.

## Accessibility and keyboard

- Use Tab/Shift+Tab to move focus and watch the visible focus outline. Enter or Space activates
  buttons and checkboxes; Enter or Space opens the focused Scan History row.
- MUI dialogs trap focus while open; press Escape or activate Cancel to close without acting.
- The current navigation item is announced with `aria-current="page"`. Icon-only buttons have
  accessible names (theme toggle, refresh, clear history, open navigation).
- The theme toggle persists in local storage under `disksage.theme-mode`.

## Collecting logs

DiskSage writes structured tracing output to **stderr** and does not create unbounded log files
automatically. The default filter is `warn,disksage_lib=info` (warnings for dependencies,
informational for DiskSage). Override with the standard `RUST_LOG` environment variable.

From PowerShell, launch the installed executable with stderr redirected:

```powershell
$env:RUST_LOG = "info"
$p = Start-Process -FilePath "$env:LOCALAPPDATA\DiskSage\disksage.exe" `
  -RedirectStandardError "$env:TEMP\disksage-stderr.log" -PassThru
# Reproduce the issue, then close the app and inspect the log:
Get-Content "$env:TEMP\disksage-stderr.log"
```

Startup logs include the DiskSage version and whether persistent scan history initialized.
Failures include worker panics, persistence errors, and event emission failures. For deeper
diagnosis use `RUST_LOG=debug` (expect verbose dependency output). Include only relevant,
redacted lines in reports. Temporary log paths are chosen by you; DiskSage does not upload
logs anywhere.

## Database and workspace notes

- History schema version is managed with SQLite `PRAGMA user_version`; schema changes are
  applied transactionally on initialization. A migration failure is reported rather than
  silently recreating the database.
- SQLite runs with WAL journaling, normal synchronization, foreign keys enabled, and a 5-second
  busy timeout. CLI/sqlite tools should close before manually editing the database.
- Do not run project scaffolders or setup commands with force/overwrite flags in the repository
  root; required documentation and configuration must be preserved.
