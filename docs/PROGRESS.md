# Progress

## M8 - Docker & Jenkins CI/CD

Status: implemented, verified, uncommitted. Awaiting review.

### Included

- **Reproducible Pinned Docker CI**:
  - Pinned toolchain version files (`.bun-version` set to `1.4.5`, `.rust-version` set to `1.100.1`).
  - Rewrote `docker/Dockerfile.ci` with multi-stage builds (`oven/bun:1.4.5` and `rust:1.100.1-bookworm`), non-interactive setup, Tauri Linux build dependencies, toolchain version assertions, and explicit `rustfmt` / `clippy` components.
  - Enhanced `compose.yaml` with named volumes (`bun-deps`, `frontend-dist`, `cargo-registry`, `cargo-target`) and an optional `jenkins` profile running `jenkins/jenkins:2.580.3-jdk21`.
  - Updated `scripts/ci-check.sh` to validate expected toolchain versions, frozen lockfiles, Prettier format check, ESLint, TypeScript typecheck, Vitest, production build, Cargo format, Clippy with `-D warnings`, and locked Cargo tests.
- **Declarative Jenkins Pipeline (`Jenkinsfile`)**:
  - Top-level Linux agent execution (`linux && x64`), concurrency control, build log retention, and 90-minute timeout.
  - Comprehensive parameterization: `RUN_WINDOWS_PACKAGE`, `PUBLISH_GITHUB_RELEASE`, `GITHUB_REPOSITORY`, and `GITHUB_CREDENTIALS_ID`.
  - Stages: Checkout, Validate Toolchains, Install Frontend Dependencies, Frontend Format/Lint/Typecheck, Frontend Tests, Rust Format and Clippy, Rust Tests, Frontend Production Build, Docker CI Validation, Windows Release Package, Archive Release Artifacts, and Publish GitHub Release.
  - Platform separation: Windows release packaging runs natively inside bounded dynamic agent acquisition (`node('windows')` with a 30-second timeout); if no Windows agent is available, the stage is skipped and marked **Unstable** without breaking Linux CI results.
- **Native Windows Release Script (`scripts/windows-release.ps1`)**:
  - PowerShell 5.1 script validating x64 Windows host, Bun 1.4.5, Rust 1.100.1 MSVC toolchain, and package version consistency.
  - Executes frozen dependency installation and `bun run tauri build`.
  - Stages release binaries (`disksage.exe` and NSIS setup installer), computes SHA256 lower-case hashes without BOM (`SHA256SUMS.txt`), and generates comprehensive signed metadata JSON (`build-metadata.json`).
- **Gated GitHub Release Publishing (`scripts/publish-github-release.sh`)**:
  - Bash automation verifying artifact checksums, checking existing release existence for idempotence, creating GitHub releases for `v*` tags, and uploading release assets securely with `GITHUB_TOKEN` secret binding.
- **Documentation**:
  - Added `docs/CI-CD.md` covering architecture, agent separation, toolchains, local validation, and Jenkins configuration.
  - Updated `README.md` with CI/CD and Docker Compose instructions.

### Commands run and results

- `docker compose config`: valid and clean.
- `docker compose build ci` and `docker compose run --rm ci`: passed successfully (all toolchain checks, frozen install, Prettier, ESLint, typecheck, Vitest, production build, cargo fmt, clippy, and cargo test).
- PowerShell Windows release script verification: ran successfully, staging portable executable, NSIS installer, SHA256SUMS.txt, and build-metadata.json.

---

## M7 - Hardening, performance, and release readiness

Status: implemented, verified, uncommitted. Awaiting review.

### Included

- Permissions, CSP, and release packaging:
  - Replaced the broad `core:default` capability with the minimum permissions required by the
    main window: `core:event:allow-listen`, `core:event:allow-unlisten`, and
    `dialog:allow-open` in `src-tauri/capabilities/default.json`.
  - Kept the strict Tauri production/development CSP, `freezePrototype`, and explicit
    `invoke_handler` command surface.
  - Changed the bundle identifier to `com.disksage.desktop` and kept custom application
    icons, product metadata, NSIS current-user installation, and the WebView2 bootstrapper
    option. `src-tauri/Cargo.toml` still builds release with LTO, one codegen unit, optimized
    code, abort-on-panic, and symbol stripping.
  - Release artifacts are produced unsigned for Windows x64 (`disksage.exe` and
    `DiskSage_0.1.0_x64-setup.exe`); signing remains an external release-process requirement.
- Startup diagnostics and documentation:
  - Structured stderr logging uses `warn,disksage_lib=info` by default and `RUST_LOG` for
    overrides. Startup logs the application version and successful persistent scan history
    initialization.
  - Added `docs/USER_GUIDE.md` covering installation, scanning, duplicate interpretation,
    safe cleanup, Scan History, keyboard/accessibility, and limitations.
  - Added `docs/TROUBLESHOOTING.md` covering diagnostics, logs, installer warnings, partial
    scans, duplicate issues, cleanup failure reasons, history recovery/reset, and database
    notes.
  - Updated `README.md` and `docs/PERMISSIONS.md` with M7 status, build/check commands,
    artifacts, security boundaries, diagnostics, repository guidelines, screenshots, and known
    limitations.
- Accessibility and keyboard hardening:
  - Added `axe-core` automated accessibility checks in `src/test/accessibility.ts` and
    integrated them into App shell, History, and populated Duplicates page tests.
  - Fixed landmark/list semantics in the primary navigation (`nav` landmark wrapping the
    navigation list) and heading hierarchy in dashboard and history detail views.
  - Added keyboard navigation/accessibility coverage for the application shell, including a
    named primary navigation landmark, current-page semantics, and theme persistence.
- Performance verification and startup probes:
  - Added ignored integration probe `src-tauri/tests/large_fixture.rs` covering a synthetic
    10,000-file/100-directory fixture: scan, analysis, duplicate detection, duplicate caps,
    and cancellation.
  - Verified the cancellation probe exits after processing at least 100 files and reports the
    expected bounded state.
- Visual documentation:
  - Captured and added packaged-app screenshots under `docs/screenshots/`: `overview.png`,
    `overview-scan.png`, `duplicates.png`, and `history.png`.
- Test coverage added:
  - Frontend: accessibility violations checks for app shell, history list/detail, and
    populated duplicate groups; 104 total tests across 16 files.
  - Rust: existing 105 tests remain passing; the ignored large-fixture probe is available for
    explicit performance runs.

### Architecture decisions

- **Least-privilege frontend boundary:** The webview receives only event listen/unlisten and
  dialog-open plugin permissions. All filesystem reads, traversal, duplicate hashing, trash
  moves, and SQLite access remain in Rust commands with explicit validation.
- **Evidence over broad guarantees:** Accessibility violations are automated and targeted;
  Windows packaging/install was verified on the target OS, while Linux CI proves only
  formatting, lint, typecheck, tests, and build inside the CI container.
- **Honest release status:** The NSIS package is unsigned and per-user. Documentation states
  SmartScreen warnings and signing requirements rather than implying trusted distribution.
- **Bounded operations:** Existing caps (analysis top-K lists, duplicate groups/files/issues,
  cleanup targets/results, history pages) and background workers remain; the large fixture
  probe exercises those limits and cancellation behavior without adding unbounded UI state.
- **Diagnostics via stderr:** Logging stays local, structured, and user-controlled through
  `RUST_LOG`; no network log upload or unbounded log files were added.

### Commands run and results

- `bunx prettier --write README.md docs/PERMISSIONS.md docs/USER_GUIDE.md docs/TROUBLESHOOTING.md docs/PROGRESS.md package.json` and `bun run format:check`: passed.
- `bun run check`: passed (`prettier --check`, `eslint`, both TypeScript configs, Vitest,
  Vite build).
  - Frontend tests: 16 test files passed, 104 tests passed.
  - Vite build: 968 modules transformed; production JS `dist/assets/index-BumiTtL3.js`
    664.12 kB (gzip 194.78 kB). Vite emitted the >500 kB single-chunk advisory.
- Rust checks:
  - `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`: passed.
  - `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings`: passed.
  - `cargo test --manifest-path src-tauri/Cargo.toml --all-targets`: 105 tests passed; the
    ignored large-fixture integration test remained ignored.
- `docker compose run --rm ci`: passed in the Linux CI container, including Prettier, ESLint,
  typechecks, 104 frontend tests, production build, cargo fmt, Clippy, and 105 Rust tests.
- Large-fixture probe:
  - `cargo test --manifest-path src-tauri/Cargo.toml --test large_fixture -- --ignored --nocapture`:
    passed.
  - Output: fixture created in 6519 ms (10,000 files, 100 directories); scan 136 ms with
    3 progress callbacks and 10,101 entries; analysis 21 ms with 1 top extension, 100 largest
    files, and 50 largest directories; duplicate detection 2575 ms with 100 of 100 groups
    shown, 10,000 files hashed, and 0 issues; cancellation 3 ms after processing 101 files.
- Release build:
  - `bun run tauri build`: succeeded in 2m17s.
  - `src-tauri/target/release/disksage.exe`: 7,772,160 bytes; File/Product version `0.1.0`,
    ProductName `DiskSage`, CompanyName `DiskSage`, description `DiskSage`, unsigned.
  - `src-tauri/target/release/bundle/nsis/DiskSage_0.1.0_x64-setup.exe`: 2,733,786 bytes
    (2.61 MiB), version `0.1.0`, product `DiskSage`, unsigned.
- Windows installer and installed-app verification:
  - Clean uninstall of the prior local build and silent install of the final build both
    exited `0`; HKCU uninstall registration reported DiskSage `0.1.0`, publisher `DiskSage`,
    and install location `C:\Users\USER\AppData\Local\DiskSage`.
  - Started the installed `disksage.exe` with `RUST_LOG=info` and stderr redirected. Captured
    `Starting DiskSage version="0.1.0"` and `Persistent scan history initialized.` The app
    created `%APPDATA%\com.disksage.desktop\disksage.db` (plus WAL/SHM sidecars) and remained
    responsive with title `DiskSage`.
  - UI Automation against the installed app selected the temporary fixture, scanned 6 files in
    5 directories (3.1 KB), and completed duplicate detection with 1 group, 2 of 2 candidates
    hashed, and 820 B reclaimable.
  - Selected `backup/report-copy.txt`: confirmed `Selected for trash` and `Kept copy` state,
    opened `Review cleanup`, verified the confirmation dialog listed the selected target and
    the trash-only/no-permanent-deletion safety text, then chose `Cancel`. Target and retained
    file paths and SHA-256 hashes remained unchanged; no trash operation was performed.
  - Navigated to Scan History, verified the persisted row and detail metrics (`Groups: 1`,
    `Reclaimable: 820 B`, `Duplicates: completed`), closed the app gracefully, relaunched,
    and verified the same persisted history detail again.
  - The final installed-app run verified the release with startup logging, the native folder
    picker, cancellation without trashing files, and restart persistence in one clean
    install/session. The initial packaged-app verification run also exercised the same
    installed workflow and captured the screenshots under `docs/screenshots/`.
- Accessibility automation:
  - `bunx vitest run src/app/App.test.tsx src/features/history/HistoryPage.test.tsx src/features/duplicates/DuplicatesPage.test.tsx`:
    passed during implementation. Axe found and the code fixes resolved an invalid list item
    landmark structure in primary navigation and h6 heading-order issues in dashboard and
    history detail.
  - Tests log only the jsdom `HTMLCanvasElement.getContext()` advisory from axe's dependency;
    no test failures occurred.

### Known limitations

- The installer is unsigned; SmartScreen warnings remain until a trusted code-signing
  certificate is integrated into the release process. Auto-updates are not implemented.
- Only Windows 10/11 x64 packaging/installed runtime was verified. Docker CI validates Linux
  formatting, lint, typecheck, tests, and build only; native Linux/macOS desktop launch and
  packaging are unverified.
- The production frontend remains one main JS chunk (664.12 kB; gzip 194.78 kB) with a Vite
  size advisory. The app is offline/local and the chunk was not split in M7.
- Large-fixture measurements are a synthetic local debug-build probe, not a universal
  performance guarantee across network drives, low-memory systems, or millions of entries.
- Accessibility coverage is automated axe/keyboard testing plus structural fixes, not a manual
  screen-reader certification across all assistive technologies.
- History detail remains read-only; it cannot restore a stored scan into the live scanner.
- Cleanup manual verification in M7 confirmed the destructive workflow up to the confirmation
  dialog and cancellation. No additional M7 trash mutation was performed; earlier M5/M6 manual
  verification exercised the actual Recycle Bin move with disposable fixtures, and the
  repeat flow remains covered by Rust/UI tests.

## M6 - SQLite persistence and scan history

Status: implemented, verified.

### Included

- Rust SQLite storage and repository (`src-tauri/src/storage/`):
  - Database initialization under the Tauri app data directory (`disksage.db`), never repository/CWD, with automatic connection configuration (`WAL` journal mode, `NORMAL` synchronous mode, foreign keys enabled, and 5-second busy timeout).
  - Versioned schema migrations (`PRAGMA user_version = 1`) that correctly initialize fresh databases and preserve existing databases without silent resets or recreation on initialization failure.
  - Repository methods (`HistoryStore`) using `rusqlite` to persist and query scan summaries, metadata, storage analysis, scan issues, duplicate reports, and cleanup reports.
  - Generation-based optimistic versioning guards (`state_generation` / `generation`) ensuring concurrent or out-of-order duplicate/cleanup workers never overwrite newer records.
- Scan lifecycle integration (`src-tauri/src/scanner/session.rs`, `src-tauri/src/commands/`):
  - Automatic persistence of completed, partial, cancelled, and failed scans, duplicate detection reports, and cleanup outcomes.
  - Thread-safe coordination between registry sessions, workers, and storage repositories.
- Tauri history commands (`src-tauri/src/commands/history.rs`, `src-tauri/src/lib.rs`):
  - `list_scan_history`: bounded pagination, folder/scan-id text search filtering, status filtering, and multi-field sorting (`started_desc`, `started_asc`, `total_bytes_desc`, `file_count_desc`).
  - `get_scan_history_detail`: retrieves full stored scan summary, storage analysis, issues, duplicate report, and cleanup history.
  - `clear_scan_history`: transactionally clears stored history with foreign key cascades while ensuring scanned files on disk are never modified.
- Frontend history API and UI (`src/api/history.ts`, `src/features/history/HistoryPage.tsx`):
  - Runtime-validated history API contracts, payload parsers, and typed Tauri command wrappers.
  - Fully interactive Scan History page with search, status filtering, sort selection, responsive table, pagination, detail view, empty/loading/error states, and confirmation dialog for clearing history.
- Test coverage added:
  - Rust: database pragmas, migrations, repository CRUD, history pagination, sorting, filtering, cascade clearing, and session generation guards (94 total Rust tests).
  - Frontend: history API parsing, page state rendering, search/filter/sort interactions, detail view, and confirmation flows (92 total frontend tests across 14 files).

### Architecture decisions

- **Local-first SQLite storage:** Storing history in SQLite under the Tauri app data directory provides persistent scan history across application restarts without requiring external servers or network access.
- **Strict separation of storage layer:** The storage module (`src-tauri/src/storage/`) encapsulates SQLite connections, migrations, and SQL queries behind a clean `HistoryStore` repository interface.
- **Non-blocking Tokio execution:** History commands run asynchronously on Tauri's blocking thread pool (`spawn_blocking`) to prevent UI freezes.
- **Generation-guarded updates:** Monotonic state generations prevent stale or out-of-order background worker completions from overwriting newer database records.

### Commands run and results

- `bun run format:check`: passed.
- `bun run lint`: passed.
- `bun run typecheck`: passed.
- `bun run test`: 14 test files passed, 92 tests passed.
- `bun run build`: passed (Vite production bundle generated successfully).
- `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`: passed.
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings`: passed.
- `cargo test --manifest-path src-tauri/Cargo.toml --all-targets`: 94 tests passed.
- `docker compose run --rm ci`: passed in the Linux CI container, including 92 frontend tests and 94 Rust tests.
- Manual verification: verified application restart persistence of scans, duplicate detection reports, and cleanup history, and confirmed clearing history does not modify files on disk.

### Known limitations

- History detail view provides read-only review and comparison of stored scan sessions; restarting or restoring a historical scan session into the live scanner is not supported.
- Stored history size grows with the number of completed scans; clearing history is supported through the UI.

## M5 - Safe cleanup workflow

Status: implemented, verified, uncommitted. Awaiting review.

### Included

- Rust cleanup models and planning (`src-tauri/src/models/cleanup.rs`, `src-tauri/src/operations/cleanup.rs`):
  - Typed cleanup targets, progress events, outcomes, statuses (`completed`, `partial`, `cancelled`, `failed`), failure reasons, and report payloads with camelCase/snake_case serialization.
  - Shared physical-file identity and baseline metadata in duplicate models/engine (`FileIdentity`, `physical_group`) support keeper and hard-link-aware cleanup validation.
  - Validates targets against a completed cached duplicate report: duplicate targets, unknown groups/files, traversal paths, paths outside the scan root, missing paths, changed identity/metadata, links/junctions/reparse points, unsupported entries, missing/unsupported keepers, and `MAX_CLEANUP_TARGETS = 500`.
  - Revalidates every target path, file identity, metadata, and retained copy immediately before moving it; rejects a target replaced by a link/reparse point or file and preserves the last unchanged copy.
  - Moves only regular files to the system trash. Pipeline stages: validate target, ensure keeper, call trash backend, record structured per-file `trashed`/`failed`/`cancelled` outcome with message and reclaimable space, and contain per-target backend panics.
  - Hard-link-aware reclaim accounting counts a physical file only when all observed hard links are trashed. Truncated duplicate groups conservatively understate or avoid duplicate counts rather than overstating remaining duplicates.
  - Cancellation stops before the next target; already processed files remain trashed, skipped targets are reported as cancelled, and partial/failed outcomes are never reported as complete success.
  - Successful cleanup updates cached scan entries and duplicate reports, recomputes analysis and duplicate summaries, and leaves reports unchanged when no target was trashed.
- Trash-only backend abstraction (`src-tauri/src/operations/trash.rs`):
  - `TrashBackend` trait with `SystemTrashBackend` and typed `TrashErrorKind` mapping (`unavailable`, `permission_denied`, `missing`, `failed`).
  - Windows uses the Shell `IFileOperation` recycle-bin API with `FOFX_RECYCLEONDELETE`, error suppression, no fallback to permanent deletion, and post-operation source-path verification. Manual testing exposed a Windows metadata-read failure in `junkyard` 0.1.0 after the file had been recycled, so Windows now uses the Shell recycle API directly and does not depend on that metadata step.
  - Non-Windows builds use maintained `junkyard = "0.1.0"` behind the same trait. Automated tests use a fake `TrashBackend`.
- Session and worker lifecycle (`src-tauri/src/scanner/session.rs`, `src-tauri/src/scanner/cancellation.rs`, `src-tauri/src/commands/cleanup.rs`, `src-tauri/src/lib.rs`):
  - Registered commands: `start_cleanup`, `cancel_cleanup`, `get_cleanup_result`; events: `cleanup-progress` and `cleanup-finished`.
  - Active cleanup lock, target-overlap locking, interlock with duplicate detection, cancellation token, bounded result retention (`MAX_CLEANUP_RESULTS = 8`), completed-session eviction (`MAX_COMPLETED_SESSIONS = 4`), stale-worker rejection, and panic containment.
  - Cleanup work runs off the async runtime worker; failures do not corrupt cached reports.
- Frontend cleanup API, state, and UI (`src/api/cleanup.ts`, `src/features/cleanup/`, `src/features/duplicates/`):
  - Runtime-validated cleanup types, events, reports, and command wrappers; strict payload parsing and report-count consistency checks.
  - `CleanupProvider` subscribes before starting, buffers early `cleanup-progress`/`cleanup-finished` events until the cleanup ID is known, validates start responses, defensively cancels mismatched responses, tracks running/finishing/cancellation/error state, fetches the final report, and refreshes both scanner and duplicate caches. Refresh failures are reported as warnings instead of fabricated success.
  - Duplicate groups require explicit file selection; the final unselected copy in each group is disabled and marked `Kept copy`. Selected files show `Selected for trash`; other unselected files show `Retained`.
  - Selection summary previews selected files, groups, selected size, and estimated space freed, with hard-link/truncation caveats and the 500-target limit.
  - Confirmation dialog lists every selected file and states that files move only to OS trash, at least one unchanged copy stays retained, and DiskSage never permanently deletes or falls back. Cleanup cannot start without confirmation.
  - Progress UI shows processed/trashed/failed/skipped counts, current path, elapsed time, cancellation state, and cancel control.
  - Finished UI distinguishes completed, partially completed, cancelled, and failed runs; shows selected size, confirmed reclaimable space, hard-link note, refresh warning, per-file outcome list with failure reasons and freed-space chips, and `Dismiss result`.
  - Scanner and duplicate providers expose `refreshReport`, and selection state resets on scan changes and clears only after a successful start.
- Test coverage added:
  - Rust: cleanup model serialization, target validation, traversal/root/group/keeper rejection, stale identity/metadata, symlink and directory-link rejection, hard-link accounting, truncated-group conservative updates, cancellation, partial failures, panic containment, cache recomputation, session locks/eviction/stale completion, and bounded cleanup results (94 total Rust tests).
  - Frontend: cleanup API/event parser validation, selection/hard-link/truncation summary calculations, provider subscription ordering/early events/defensive cancellation/cancel errors/refresh warnings, selection/keeper/confirmation/start/clear behavior, progress/cancel UI, partial-safe outcome display, dismissal, cleanup errors, and refreshed empty reports (92 total frontend tests across 14 files).

### Architecture decisions

- **Rust owns trust and mutations:** The frontend sends only selected cleanup targets and presentation state. Rust revalidates them against the cached scan and duplicate baselines immediately before cleanup and owns all trash calls, cache updates, and per-file outcomes.
- **OS trash only, no permanent fallback:** The backend rejects unsupported targets rather than deleting them another way. Windows uses `IFileOperation` with `FOFX_RECYCLEONDELETE` and verifies the source path moved; non-Windows uses `junkyard`. A failure is surfaced as a failure even though a previous successful trash operation cannot be rolled back automatically.
- **Last-copy and hard-link invariants:** The UI prevents selecting a lone keeper and the backend re-checks keeper availability/identity. Reclaim estimates and confirmed totals count each physical file once and only when observed links are moved.
- **Conservative cache reconciliation:** Caches are updated only from confirmed trashed outcomes. Truncated groups are understated rather than overstating remaining duplicates; refresh warnings are surfaced if the UI cannot reload updated reports.
- **Bounded, cancellable work:** Cleanup targets are capped at 500, stored cleanup results are bounded, workers are isolated from the async runtime, and cancellation skips remaining targets while preserving confirmed outcomes.

### Commands run and results

- `bun run format:check`: passed.
- `bun run lint`: passed.
- `bun run typecheck`: passed.
- `bun run test`: 14 test files passed, 92 tests passed.
- `bun run build`: passed (Vite production bundle generated; Vite emitted the existing >500 kB chunk advisory to address during M7 hardening).
- `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`: passed.
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings`: passed.
- `cargo test --manifest-path src-tauri/Cargo.toml --all-targets`: 94 tests passed.
- `docker compose run --rm ci`: passed in the Linux CI container, including 92 frontend tests and 94 Rust tests.
- Manual Tauri verification through UI Automation against `C:\Users\USER\AppData\Local\Temp\opencode\disksage-m5-fixture`:
  - Fixture: two identical `16384`-byte files, `pairs/cleanup-a.bin` and `pairs/cleanup-b.bin` (SHA-256 `E6494C86814963A758F59BF832E78DF26F8415657CDF64BD2EB1A3E18721BCC9`).
  - Verified baseline duplicate group, `16.0 KB` estimated reclaimable space, explicit selection of `cleanup-a.bin`, disabled `cleanup-b.bin` with `Kept copy`, `Selected for trash` indicator, and selection preview showing 1 file / `16.0 KB`.
  - Verified confirmation dialog listed only the selected file and safe trash-only copy, then confirmed `Move 1 file to trash`.
  - Verified `Cleanup completed`, `1 file moved to the system trash.`, per-file `Moved to trash` / `Frees 16.0 KB`, refreshed duplicate summary with `0` groups, `0 B` estimated reclaimable, `No duplicate files found`, and Overview refreshed to `16.0 KB`.
  - Verified `cleanup-a.bin` left the original path, retained `cleanup-b.bin` SHA-256 was unchanged, and the Windows Recycle Bin contained a newly created `$I` metadata item referencing the original target path with a matching `$R` data payload hash. The test fixture and test Recycle Bin item were removed after verification.
  - Manual verification covered the successful trash workflow on Windows 10/11; cancellation, partial failures, stale targets, hard-link accounting, and error UI paths are covered by automated tests. Native Linux/macOS desktop trash behavior was not manually verified.

### Known limitations

- Actual trash availability depends on the OS and filesystem; when the OS cannot recycle a file, cleanup fails safely instead of permanently deleting it. Network filesystems or volumes without a recycle bin may reject cleanup.
- `junkyard` is used only on non-Windows targets; native Linux/macOS trash behavior was compiled in Linux CI but not launched or manually verified.
- Cleanup results and history remain in memory for the current application session; persistent scan/cleanup history is deferred to M6. The most recent 8 cleanup results are retained in the scan registry.
- The UI does not provide restore-from-trash or empty-trash actions; users recover or remove trashed files through the operating system.
- Manual Windows desktop verification was performed through UI Automation for the primary cleanup path; additional interactive edge cases remain covered by automated tests.

## M4 - Duplicate Detection

Status: implemented, verified, and committed (`c9cc4ea`).

### Included

- Rust duplicate engine (`src-tauri/src/duplicate/engine.rs`, `src-tauri/src/models/duplicate.rs`):
  - Groups captured file entries by size first and hashes only size groups with at least two candidate files.
  - Streams BLAKE3 hashes through a bounded 64 KiB default buffer; a group requires at least two distinct physical files with matching size and content hash.
  - Handles zero-byte duplicates, large/chunked files, multiple groups, same-size different-content files, deterministic ordering, and payload caps (`100` groups, `100` files per group, `50` issue previews) without losing summary totals.
  - Validates and re-checks root boundaries, symlinks, and reparse points before hashing; skips linked entries and rejects linked roots.
  - Detects files that vanish, become inaccessible, change size, change modification time after the scan, change while hashing, or are replaced at the same path while hashing. Changed, missing, and unreadable files are excluded and reported as typed issues instead of aborting the run.
  - Supports BLAKE3 streaming cancellation and interval-based progress snapshots; cancelled reports preserve only groups confirmed from fully hashed candidates and never claim completion.
  - Uses physical file identity (Unix `dev`/`ino`; Windows `GetFileInformationByHandle` through target-specific `windows-sys`) to reuse hashes for hard links, identify hard-linked entries, and compute reclaimable space from distinct physical files. Groups need at least two distinct physical files, so hard-link-only aliases to one physical file are not reported as duplicate storage.
  - Cached per scan session in `ScanRegistry`: failed or missing scans are rejected; active jobs are isolated by scan ID and cancellation token; replacing a job cancels the previous worker; stale completions are rejected; evicting a scan cancels its duplicate work and drops its cached report.
- Typed Tauri commands and events (`src-tauri/src/commands/duplicates.rs`):
  - `start_duplicate_detection`, `cancel_duplicate_detection`, and `get_duplicate_report`.
  - Dedicated background worker thread with panic recovery, cache-before-event ordering, and `duplicate-progress` / `duplicate-finished` events.
- Frontend API and duplicate detection state (`src/api/duplicates.ts`, `src/features/duplicates/`):
  - Runtime-validated duplicate report, group, file, issue, progress, event, and response contracts plus typed command wrappers and event listeners.
  - `DuplicateDetectionProvider` automatically starts detection for completed, partial, and cancelled scans, forwards progress, presents cancellation state, loads the cached report on completion, and resets/cancels when the scanner becomes idle, scanning, or failed.
  - `DuplicatesPage` provides idle/waiting/preparing/detecting/finished/error states, progress metrics, summary totals, source-scan warnings, issue previews, hard-link badges and estimates, truncation notices, file-name/path/hash search, sort key and direction controls, and visually separated group cards.
  - No delete, move, or cleanup actions are exposed; cleanup remains deferred to M5.
- Test coverage added:
  - Rust: identical files with different names/paths, same-size different content, unique-size hashing avoidance, multiple groups, empty/zero-byte files, large chunked files, boundary-byte and same-size replacement changes, disappeared/changed/modified files, cancellation and progress, permission/missing classification, symlink/reparse boundaries, payload caps, hard-link accounting, session isolation, stale-worker rejection, eviction, and serialization (72 total Rust tests).
  - Frontend: API parsing/validation and event payloads, provider auto-start/progress/cancellation/reset/race/error behavior, page rendering, progress/cancellation, summary/issue/hard-link/truncation presentation, search/sort interactions, and all empty/loading/partial/cancelled/failed states (76 total frontend tests across 11 files).

### Architecture decisions

- **Detect after scan capture, in Rust:** Duplicate detection is triggered from the completed/partial/cancelled scan report because it needs the captured size and path set. Rust owns candidate grouping, hashing, issue handling, and report persistence in memory; React validates and presents the typed result.
- **Size-first and streaming:** Candidate grouping by size avoids hashing unique-size files, while BLAKE3 reads in bounded chunks to limit memory use and allow cancellation between chunks. Hard-link identity caching avoids re-reading the same physical file.
- **Truthful incomplete states:** Duplicate results carry the source scan status, detection cancellation status, issue totals, and truncation metadata. The UI distinguishes cancelled detection, partial/cancelled source scans, skipped files, and failed detection rather than treating every result as a complete duplicate inventory.
- **Hard links are reviewable but not double-counted:** Physical identity marks hard-linked entries for review and keeps reclaimable estimates conservative. A hard-link-only pair is not a duplicate group because deleting one path would not reclaim storage.

### Commands run and results

- `bun run format:check`: passed.
- `bun run lint`: passed.
- `bun run typecheck`: passed.
- `bun run test`: 11 test files passed, 76 tests passed.
- `bun run build`: passed (Vite production bundle generated successfully; Vite emitted the >500 kB chunk advisory to address during M7 hardening).
- `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`: passed (verified in Docker CI).
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings`: passed.
- `cargo test --manifest-path src-tauri/Cargo.toml --all-targets`: 72 tests passed.
- `docker compose run --rm ci`: passed in the Linux CI container, including 76 frontend tests and 72 Rust tests.
- Manual Tauri verification through UI Automation against `C:\Users\USER\AppData\Local\Temp\opencode\disksage-m4-fixture`:
  - Fixture: `8192`-byte identical `media/photo-a.bin` and `media/photo-b.bin`; `4096`-byte identical `docs/report.txt` and `archive/report-copy.txt`; `2048`-byte content shared by hard-linked `hardlinks/original.dat`/`hardlinks/alias.dat` plus independent `hardlinks/independent.dat`; zero-byte `empty/empty-a.txt` and `empty/empty-b.txt`; and same-size `1024`-byte `same-size/same-size-a.txt` and `same-size/same-size-b.txt` with different content.
  - Selecting the fixture and running a scan auto-started duplicate detection and rendered **4 duplicate groups**, **14.0 KB estimated reclaimable space**, **10 of 11 candidate files hashed**, **30.0 KB hashed**, BLAKE3 group hashes, source/detection status chips, and two `Hard link` badges. Non-duplicate same-size files were excluded from groups, and no cleanup controls or post-completion cancel button were present.
  - Verified search filtering to the photo group, clearing search, ascending reclaimable sort reordering zero-byte groups before the largest group, and returning to Overview with the M3 `32.0 KB` storage summary preserved. The hard-linked pair shared one physical-file hash (one path reused the cached result) and did not inflate reclaimable storage.
  - Manual verification was performed on Windows 10/11; native Linux desktop behavior is not yet verified.

### Known limitations

- At M4 completion, cleanup workflows (M5) and scan-history persistence (M6) were not implemented yet; M5 is now covered above. Duplicate results are in memory for the current scan session and are not persisted across application restarts.
- Group file lists, issues, and groups are bounded for IPC responsiveness (`100` groups, `100` files per group, `50` issue previews); totals and group counts remain accurate, while search and sort act on the loaded groups and their loaded files.
- Duplicate detection runs automatically once after each successful scan; rerunning requires a new scan until a manual re-run control is added.
- Hard-link-only aliases to one physical file are excluded from duplicate groups to avoid overstating reclaimable storage.

## M3 - Storage analysis and dashboard

Status: implemented, verified, and committed (`d3e697c`).

### Included

- Rust storage analysis (`src-tauri/src/analyzer/storage.rs`, `src-tauri/src/models/analysis.rs`):
  - Aggregates captured scan entries into total bytes, file count, directory count, zero-byte file count, category usage, extension usage, largest files, and largest directories.
  - Normalizes extensions to lowercase, categorizes common document, image, video, audio, archive, code, and application extensions, and safely groups unknown or extensionless files under `other`.
  - Recursively accumulates directory totals from captured file ancestors while excluding the scan root from the largest-directories list because the root total is already in the summary.
  - Uses deterministic sorting and bounds IPC payloads: up to 100 largest files, 50 largest directories, and 20 top extensions.
  - Treats partial and cancelled scans as captured-entry-only analysis without claiming complete coverage.
- Analysis is computed once when a scan finishes and cached with the completed session in `ScanRegistry`; `get_scan_report` returns it as `ScanReport.analysis`. Progress and completion events remain unchanged.
- Typed frontend report contract (`src/api/scanner.ts`):
  - Added `StorageAnalysis`, category, extension, largest-file, and largest-directory types.
  - Added runtime validation for analysis fields, category enums, extensionless groups, nullable modification times, and malformed payloads.
- Analysis dashboard and M3 pages (`src/features/analysis/`, `src/features/dashboard/`, `src/features/large-files/`, `src/features/file-types/`):
  - Overview now shows real storage summary metrics, category breakdown bars, top extensions, largest files, and largest directories instead of the milestone placeholder.
  - Large Files and File Types pages now render real analysis instead of `Planned for M3` placeholders. M4 and M6 placeholders remain unchanged.
  - Tables support search, sorting, pagination, bounded row counts, and horizontal scrolling on narrow screens.
  - `AnalysisStateBoundary` distinguishes idle, scanning/finishing, failed, complete, completed-with-warnings, partial, and cancelled states, with status labels, incomplete-scan notices, and useful empty/error states.
  - Layouts use MUI theme tokens and responsive grids, and tables expose accessible labels, progress bars, and sortable headers.
- Test coverage added:
  - Rust: known fixture-directory aggregates, nested directory totals, category mapping, normalized/unknown/extensionless extensions, empty scans, zero-byte files, partial captured sets, deterministic sorting, payload caps, serialization, and cached partial-report analysis.
  - Frontend: API parsing and malformed analysis payloads, formatting/division-by-zero behavior, category bars, extension/file/directory search-sort-pagination interactions, overview and page state transitions, incomplete-scan labels, and dashboard integration with a completed scan report.

### Architecture decisions

- **Compute once in Rust at scan completion:** Storage analysis is derived from the final captured entries in `commands/scanner.rs` and cached beside the scan result in `ScanRegistry`. `get_scan_report` returns the cached analysis rather than recomputing it or streaming it in progress events.
- **Bounded report payloads:** Caps on extensions, files, and directories keep reports responsive while summaries and category totals still account for all captured entries.
- **Presentation-only frontend calculations:** The frontend validates and formats backend analysis and computes display percentages from backend totals; it does not re-aggregate raw scan entries.
- **Explicit incomplete-scan communication:** Scan status and warning counts determine the analysis badge and notice so partial or cancelled results are visibly distinguished from complete scans.

### Commands run and results

- `bun run format:check`: passed.
- `bun run lint`: passed.
- `bun run typecheck`: passed.
- `bun run test`: 8 test files passed, 54 tests passed.
- `bun run build`: passed (Vite production bundle generated; Vite emitted a >500 kB chunk advisory to address during M7 hardening).
- `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`: passed.
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings`: passed.
- `cargo test --manifest-path src-tauri/Cargo.toml --all-targets`: 43 tests passed.
- `docker compose run --rm ci`: passed in the Linux CI container, including 54 frontend tests and 43 Rust tests.
- `bun run tauri dev`: desktop application launched and manually verified through UI Automation against a known fixture directory (`4096`-byte `media/photo.PNG`, `2048`-byte `docs/report.pdf`, empty `docs/empty.txt`, and `7`-byte extensionless `README`). Verified 4 files, 3 folders, 6.0 KB total, image/document/other category shares, normalized extensions, largest file and directory lists, largest-files search filtering, and the Large Files and File Types pages.

### Known limitations

- At M3 completion, duplicate detection (M4), cleanup workflows (M5), and scan-history persistence (M6) were not implemented yet; M4 is now covered above.
- Analysis is held in memory for the completed scan session and is not persisted across application restarts until M6.
- Manual desktop verification was performed on Windows 10/11; native Linux desktop behavior is not yet verified.
- Extension categorization is a fixed built-in mapping; unrecognized and extensionless files are grouped safely under `other`.
- Navigation remains local React state and resets to Overview on application restart.

## M2 - Filesystem scanner and Tauri dialog integration

Status: implemented, verified, and committed (`673e113`).

### Included

- Native directory selection via `@tauri-apps/plugin-dialog` (`open({ directory: true })`), gated by the `dialog:allow-open` Tauri capability.
- Robust Rust recursive filesystem scanner (`src-tauri/src/scanner/`):
  - Traversal with root validation, canonicalization, and strict relative-path boundary checks to prevent path traversal escape.
  - Automatic detection and skipping of symbolic links and Windows reparse points (`FILE_ATTRIBUTE_REPARSE_POINT`) to avoid cycles and escape vectors.
  - Bounded worker pool (default parallelism clamped between 1 and 8) using a shared queue and condition variables.
  - Non-blocking asynchronous scan initiation with detached thread execution, panic recovery, throttled 100ms progress events (`scan-progress`), and completion events (`scan-finished`).
  - Thread-safe session management (`ScanRegistry`) with independent cancellation tokens (`AtomicBool`), unique `scan-N` identifiers, and bounded completed result storage (retaining up to 4 completed sessions).
  - Status classification distinguishing `completed`, `partial` (when non-fatal I/O, permission, or not-found errors occur), `cancelled`, and `failed`.
  - Issue preview capping (`REPORT_ISSUE_LIMIT = 50`) in reports while maintaining total issue counts.
- Typed frontend scanner architecture (`src/api/scanner.ts` and `src/features/scanner/`):
  - `ScannerProvider` managing application-wide scan state, lazy Tauri event subscriptions, duplicate start protection, and report retrieval.
  - `ScannerPanel` on the Overview dashboard providing native folder picking, start/cancel controls, real-time progress metrics (files, folders, size, duration, current path), status chips, and detailed issue lists for partial scans.
- Comprehensive test coverage:
  - 31 backend unit and integration tests covering traversal, empty directories, count/size accumulation, symlink/junction boundary checks, root validation, status classification, cancellation, session isolation, and report capping. (Windows tests use `mklink /J` junctions because administrator privileges are required to create symbolic links).
  - 25 frontend tests (Vitest + React Testing Library) covering the scanner provider and panel interactions, folder selection, start guardrails, progress updates, cancellation flow, partial warnings, and error handling.

### Architecture decisions

- **Bounded concurrency:** The Rust orchestrator uses a worker pool capped at 8 threads to prevent thread starvation and excessive memory pressure on large directories.
- **Flat progress payloads:** `scan-progress` events emit lightweight aggregate counters (`filesScanned`, `directoriesScanned`, `bytesScanned`, `issuesCount`, `currentPath`, `elapsedMs`) rather than streaming every discovered file entry, keeping IPC overhead minimal.
- **Backend result storage with issue capping:** Full scan results remain in backend memory (`ScanRegistry`), while the `get_scan_report` command returns a summary and a capped issue preview (up to 50 items) to prevent massive IPC payloads from freezing the UI.
- **Secure path boundary enforcement:** The scanner validates root candidates, rejects symlinks and directory junctions as roots, and re-validates each traversed directory against the canonical root boundary.
- **Local state and context:** Scan state is hoisted via `ScannerProvider` in `App.tsx` so state persists across navigation between dashboard sections.

### Commands run and results

- `bun run format:check`: passed.
- `bun run lint`: passed.
- `bun run typecheck`: passed.
- `bun run test`: 6 test files passed, 25 tests passed (including `ScannerPanel.test.tsx` and `scanner.test.ts`).
- `bun run build`: passed (Vite production bundle generated successfully).
- `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`: passed.
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings`: passed.
- `cargo test --manifest-path src-tauri/Cargo.toml --all-targets`: 31 tests passed successfully.
- `docker compose run --rm ci`: passed successfully in the Linux CI container (Bun checks, Vitest, Vite build, Cargo fmt, Clippy, and Cargo tests).
- `bun run tauri dev`: desktop application launched; UI Automation and manual inspection verified the new scanner panel, native folder selection, scan execution, and progress/result reporting.

### Known limitations

- At M2 completion, storage analysis (M3), duplicate detection (M4), cleanup workflows (M5), and history persistence (M6) were not implemented yet; M3 is now covered above.
- Navigation does not use URL routing and resets to Overview on application restart.
- Custom branding and icons are deferred to M7.

## M1 - Desktop shell and Rust command boundary

Status: implemented, committed, and pushed (`9fb2990`).

- Desktop shell with DiskSage branding, a persistent sidebar on desktop, a temporary
  navigation drawer on narrow windows, a page header, and a scrollable content area.
- Sidebar navigation for Overview, Large Files, File Types, Duplicates, and Scan History.
- Overview page with a live Rust status panel and honest milestone information. The other
  destinations use truthful empty states tied to M3, M4, and M6; no fake metrics or actions
  were added.
- Centralized MUI light and dark themes with intentionally different palettes and component
  defaults. Theme mode is provided through `ThemeModeProvider`, persisted in
  `localStorage` under `disksage.theme-mode`, and falls back to the operating-system
  preference when no stored value exists.
- Typed frontend command layer: `invokeCommand`, structured `TauriCommandError`
  normalization, runtime validation of the application status payload, and `fetchAppStatus`.
- Rust status model (`AppStatus`), structured `AppError` serialized as
  `{ "code": "...", "message": "..." }`, and a thin `get_app_status` command registered in
  `invoke_handler`.
- Tauri capabilities remain limited to `core:default` for the main window. The command and
  permission boundary is documented in `docs/PERMISSIONS.md`.
- Tests added for the shell, navigation, theme persistence, API validation/error handling,
  dashboard loading/success/error states, Rust status metadata, and error serialization.

### Architecture decisions

- Navigation is local React state rather than React Router. The current application has a
  single window with one active section, so a routing dependency would add cost without
  benefit. This can be revisited if deep links or multiple top-level windows are required.
- Frontend pages remain feature-oriented under `src/features`, with shared presentation in
  `src/components` and the typed command boundary in `src/api`.
- Rust owns the status contract. The frontend validates the response at runtime instead of
  trusting an unchecked generic payload.
- Command handlers stay thin. `get_app_status` returns `AppStatus::current()`; metadata and
  error behavior live in the model and error modules.

### Commands run and results

- `bun run format:check`: passed.
- `bun run lint`: passed.
- `bun run typecheck`: passed.
- `bun run test`: 4 test files passed, 11 tests passed.
- `bun run build`: passed (938 modules, production bundle generated).
- `cargo fmt --all -- --check`: passed.
- `cargo clippy --all-targets --all-features -- -D warnings`: passed.
- `cargo test --all-targets`: 7 tests passed.
- `bun run tauri dev`: desktop window opened with title `DiskSage`, Vite served HTTP 200,
  and UI Automation exposed the navigation labels, `Application status`, `Connected`,
  version `0.1.0`, environment `development`, and the theme toggle. The theme toggle was
  invoked through the desktop UI, the changed preference survived a relaunch, and the
  Large Files navigation opened its empty state.
- `docker compose run --rm ci`: passed after the M1 changes, including frontend checks,
  Rust formatting, Clippy, and tests.

### Known limitations

- Scanner, analysis, duplicate detection, cleanup, and history features are intentionally
  not implemented yet.
- Navigation does not use URL routing and resets to Overview when the application restarts.
- The Tauri template icons remain in place; custom branding is deferred to M7.
- Light and dark themes are implemented and covered by tests, but only the Windows desktop
  shell has been manually launched and inspected.

## M0 - Repository and engineering foundation

Status: implemented and pushed. Maintenance verification completed, uncommitted.

### Environment notes

- Initial machine state: Rust/Cargo/rustup, MSVC Build Tools, and Windows SDK were missing.
  With user approval, rustup stable (1.100.1, `x86_64-pc-windows-msvc`) and Visual Studio 2022
  Build Tools with the C++ workload plus Windows SDK 10.0.26100.0 were installed.
- Bun 1.4.5, Node.js 26.13.1, Git 2.33.0, Docker 29.10.2, Docker Compose 5.8.1, and
  WebView2 159.0.4402.72 were already available.
- The directory was not a Git repository; `git init` was run. No commit was created.

### Included

- Tauri 2.13.1 + React 19.3.1 + TypeScript 6.0.3 + Vite 8.4.5 project scaffolded with Bun.
- MUI 9.6.0 and MUI Icons installed and wired to a base application theme.
- Frontend feature-oriented directory structure and Rust layered module structure created.
- Prettier, ESLint, TypeScript checks, Vitest, React Testing Library, rustfmt, and Clippy
  configured. A single frontend smoke test verifies the initial application renders.
- `.gitignore`, `.editorconfig`, `.dockerignore`, `.prettierrc.json`, `.prettierignore`, and
  README added.
- Linux CI Dockerfile, `compose.yaml`, and `scripts/ci-check.sh` added. The CI image builds
  successfully and contains Bun 1.5.0 and Rust 1.100.1.

### Commands run and results

- `bun install`: passed.
- `bun run format:check`: passed.
- `bun run lint`: passed.
- `bun run typecheck`: passed (application and tooling configs).
- `bun run test`: 1 test file passed, 1 test passed.
- `bun run build`: passed (Vite production build, 909 modules, `dist/assets/index-B_fYdT8F.js`).
- `cargo fmt --all -- --check`: passed.
- `cargo clippy --all-targets --all-features -- -D warnings`: passed.
- `cargo test --all-targets`: passed, 0 tests currently (no Rust behavior implemented yet).
- `cargo build`: passed.
- `bun run tauri dev`: Vite served `http://localhost:1420` with HTTP 200 and the desktop
  window opened with title `DiskSage`; processes were stopped after verification.
- `docker compose config --quiet`: passed.
- `docker compose build`: passed (`disksage-ci:latest` built).
- `docker run --rm disksage-ci:latest bash -c "bun --version && rustc --version && cargo --version"`:
  passed (Bun 1.5.0, rustc 1.100.1, cargo 1.100.1).

### Maintenance verification

- Git state checked: branch `main`, tracking `origin/main`, clean working tree before
  maintenance. `DISKSAGE_PROJECT_PLAN.md` exists (21,528 bytes) and is tracked in commit
  `75ea6fa`.
- Plan disappearance review: M0 scaffolding used
  `bunx create-tauri-app@latest . --manager bun --template react-ts --identifier com.disksage.app --yes --force --tauri-version 2`
  in the non-empty repository root. The plan was read from the root immediately before that
  command and was absent from the root listing immediately after template creation. A search
  of repository files for cleanup/removal commands found no script that deletes root
  documentation; the only matches were Docker package-list cleanup, the React test cleanup
  import, and process documentation. The `--force` scaffolder run in the repository root is
  the evidenced cause of the deletion.
- Safeguards added: `README.md` now documents not to use force/overwrite scaffolders in the
  repository root and to preserve project documentation. `scripts/ci-check.sh` fails if
  `DISKSAGE_PROJECT_PLAN.md`, `README.md`, or `docs/PROGRESS.md` is missing.
- `docker compose build` after adding `rustup component add rustfmt clippy` to
  `docker/Dockerfile.ci`: passed.
- `docker compose run --rm ci`: initially failed at `cargo fmt` because the Rust base image
  lacked the rustfmt component. After the Dockerfile fix, the full script passed:
  - `bun install --frozen-lockfile`: passed (no lockfile changes).
  - `bun run format:check`, `lint`, `typecheck`: passed.
  - `bun run test`: 1 test passed.
  - `bun run build`: passed (909 modules).
  - `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`: passed.
  - `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings`:
    passed.
  - `cargo test --manifest-path src-tauri/Cargo.toml --all-targets`: passed, 0 tests.
- README wording reviewed: removed the unverified cross-platform claim; it now states Windows
  10/11 (x64) is the initial target and Linux support is not yet verified.

### Deferred to later milestones

- Application shell, navigation, and light/dark theme switching (M1).
- Tauri commands and frontend command wrappers (M1).
- Scanner, analysis, duplicate detection, cleanup workflows, and SQLite persistence (M2-M6).
- Jenkins pipeline and release packaging (M8).

### Known limitations

- The Tauri template icons remain in place; custom branding is deferred to M7.
- No Rust behavior tests exist yet; `cargo test` runs successfully with 0 tests.
