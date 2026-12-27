# DiskSage User Guide

This guide describes DiskSage 0.1.0 on Windows 10/11 x64. DiskSage runs locally, analyzes
folders you select, stores history on your computer, and makes no network requests.

## Install and first launch

1. Run `DiskSage_0.1.0_x64-setup.exe` from the release build output. The installer is
   per-user and installs under `%LOCALAPPDATA%\DiskSage` with a Start Menu shortcut.
2. If Microsoft Edge WebView2 Runtime is missing, the installer can download the bootstrapper
   silently. Most current Windows 10/11 systems already include it.
3. Launch **DiskSage** from the Start Menu. The Overview page shows **Connected** and the
   backend version under **Application status** when the Rust backend is healthy.
4. The installer is currently unsigned, so SmartScreen may show a warning. Confirm you
   obtained the installer from a trusted build before choosing **More info > Run anyway**.

Uninstall through Windows Settings > Apps > DiskSage. Uninstalling the app does not delete
your scan history database automatically; see [Troubleshooting](TROUBLESHOOTING.md#reset-local-history).

## Overview and scanning

1. On **Overview**, choose **Choose folder** and select the folder to inspect.
2. Choose **Start scan**. Scanning is read-only: DiskSage reads names, sizes, timestamps, and
   metadata but does not modify scanned files.
3. While scanning, the panel shows elapsed time, files, folders, size seen, issues, and the
   current path. Choose **Cancel scan** to request cancellation. Cancellation stops before
   further work and reports only items processed so far.
4. Results show one of these statuses:
   - **Completed**: traversal finished without filesystem errors.
   - **Partial**: traversal finished but some entries could not be read or were skipped as
     errors; captured totals cover only readable/captured items.
   - **Cancelled**: you cancelled the scan; counts reflect work completed before cancellation.
   - **Failed**: the scan could not run (for example, the selected folder disappeared or the
     root is not a directory/link). The error message explains recovery.
5. If a completed or partial scan had warnings, the result explains them. Skipped symbolic
   links, junctions, reparse points, and unsupported entries are listed as issues and never
   followed outside the selected folder.
6. After a scan, the dashboard shows total size, files, folders, zero-byte file count,
   storage by category, top extensions, largest files, and largest directories. Tables support
   search, column sorting, and pagination.

If saving history fails (for example, the database cannot be opened), the scan result remains
available and a warning explains that it could not be persisted. The app can keep running
without persistence; see [Troubleshooting](TROUBLESHOOTING.md).

## Large Files and File Types

These pages present the analysis from the current scan:

- **Large Files** ranks captured files, with search and sorting by name, category, extension,
  size, or modified time. Up to 100 largest files are retained.
- **File Types** visualizes categories and extensions. Up to 20 extensions ranked by bytes and
  up to 50 largest directories are retained.

Choosing a different folder and scanning again replaces the live analysis with the new scan.

## Duplicate detection

Duplicate detection starts automatically after a completed, partial, or cancelled scan
captures file sizes.

1. Candidates are grouped by exact file size first; only same-size candidates are hashed.
2. BLAKE3 hashes are streamed in chunks and confirmed duplicates are grouped by content hash.
   Files that change or disappear during hashing are reported as issues and excluded.
3. The page shows progress while hashing and supports **Cancel detection**. Cancelling leaves
   already confirmed work unreported as a complete result; the page shows the cancelled state.
4. A finished report shows:
   - **Duplicate summary**: total group count, estimated reclaimable bytes, files hashed, bytes
     hashed, and whether groups or file lists were truncated.
   - **Duplicate groups**: one card per confirmed group with hash, per-file size, full relative
     path, modified time when available, physical-copy count, and reclaimable estimate.
   - **Issues**: skipped or changed files, with a shown/total count when previews are capped.
5. Estimates account for physical files and hard links. Hard-linked entries that share the same
   physical file do not inflate reclaimable space, and a group containing only hard links is not
   treated as reclaimable duplicate storage.

Limits: reports retain at most 100 duplicate groups, 100 files per group, and 50 issue previews.
Totals and truncation flags remain explicit so capped lists are never presented as complete.

## Cleanup selected duplicates

Cleanup is deliberate and trash-only.

1. In a completed duplicate report, tick the specific files you want removed. Each file shows a
   checkbox labeled `Select <relative path>`.
2. Selection rules:
   - At least one unchanged copy in every group must remain. A group with only one selectable
     remaining copy disables selecting the last copy and marks it **Kept copy** / **Retained**.
   - Unselected files show **Retained**; selected files show **Selected for trash**.
   - The selection summary previews selected file count, groups, selected bytes, and estimated
     space freed, accounting for hard links and truncation limits.
   - A cleanup run accepts at most 500 targets. Select fewer files if the limit is exceeded.
3. Choose **Review cleanup** to open the confirmation dialog. It lists every file that will be
   moved and states that files go only to the operating system trash, at least one unchanged
   copy stays retained, and DiskSage never permanently deletes or falls back to permanent
   deletion.
4. Choose **Move N file(s) to trash** or **Cancel**. Starting cleanup cannot happen without
   confirmation.
5. During cleanup, progress shows processed, trashed, failed, and skipped counts, the current
   path, elapsed time, and a cancel control.
6. On completion, the result distinguishes **completed**, **partially completed**, **cancelled**,
   and **failed** runs. It shows selected size, confirmed reclaimable space, hard-link notes,
   per-file outcomes with reasons/messages and freed-space chips, and a **Dismiss result**
   button. A refresh warning appears if updated scan/duplicate reports could not be reloaded.

### Cleanup safety guarantees

- Rust revalidates every target immediately before moving it: path boundary inside the scan
  root, no traversal, cached duplicate group membership, unchanged file identity and metadata,
  no link/junction/reparse point, supported regular file, and an unchanged retained keeper.
- Only the operating system trash/recycle bin is used. If the trash is unavailable, the file
  fails with an explicit reason; there is no permanent-delete fallback.
- A failure after some files were already trashed is reported honestly as partial/failed; the
  already-trashed files are not reported as retained and cannot be rolled back automatically.
- Trashed files are removed from cached scan and duplicate reports only after confirmed trash
  outcomes. Cancelling skips remaining targets and preserves confirmed outcomes.

## Scan History

**Scan History** stores completed, partial, cancelled, and failed scan summaries plus analysis,
issues, duplicate reports, and cleanup outcomes in a local SQLite database.

- **Search** by folder path or scan ID and press Enter or click **Search** (up to 256
  characters).
- **Status** filters by completed/partial/cancelled/failed scan status.
- **Sort by** switches between newest first, oldest first, largest size, and most files.
- **Refresh** reloads the current query. **Clear all history** opens a confirmation dialog; it
  deletes stored records only and never modifies scanned files or the recycle bin.
- Pagination displays up to 10 scans per page and shows how many items are loaded versus the
  total.
- Activate a row with mouse click, or focus it and press **Enter** or **Space**, to open detail.
  Detail shows the scan summary, storage analysis, duplicate report summary if present,
  cleanup history (including truncated count when only the newest cleanup reports are stored),
  and a **Back to history** button. Detail loading errors provide **Retry**.

History survives application restarts. If storage initialization fails, history commands return
an understandable error and new scans continue in memory with a persistence warning when
possible. See [Troubleshooting](TROUBLESHOOTING.md#history-and-persistence).

## Theme, navigation, and accessibility

- Use the left navigation or the mobile drawer button at narrow widths. The current section is
  marked `aria-current="page"`.
- The theme button toggles light/dark mode and persists the preference in local storage.
- All controls are keyboard reachable; Tab/Shift+Tab move focus, Enter or Space activate
  buttons, checkboxes toggle with Space, and history rows open with Enter or Space. Dialogs
  keep focus within the dialog and close with Escape or Cancel.
- Pages use named navigation, main, and banner landmarks, a single page heading, ordered
  section headings, labeled form controls, and accessible names for icon-only buttons.
