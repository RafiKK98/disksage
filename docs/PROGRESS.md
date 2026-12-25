# Progress

## M3 - Storage analysis and dashboard

Status: implemented, verified, uncommitted. Awaiting review.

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

- Duplicate detection (M4), cleanup workflows (M5), and scan-history persistence (M6) are intentionally not implemented yet.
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
