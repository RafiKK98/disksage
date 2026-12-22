# DiskSage --- Project Plan

**Project type:** Cross-platform desktop application\
**Primary language:** Rust\
**Desktop framework:** Tauri 2\
**Frontend:** React + TypeScript + Vite + MUI\
**Target initial platform:** Windows 10/11 (x64)\
**Additional target:** Linux, where practical\
**Estimated scope:** Medium, approximately 3--5 weeks of focused
development\
**Status:** Planning

------------------------------------------------------------------------

## 1. Product vision

DiskSage is a polished desktop utility for understanding and managing
disk usage. It scans user-selected directories, summarizes storage
consumption, identifies large files and duplicate content, and provides
safe file-management workflows.

The application should feel like a credible desktop product rather than
a CRUD demonstration. Rust must own the performance-sensitive and
operating-system-facing functionality. React is responsible for
presentation and user interaction.

### Core user outcomes

1.  Understand where disk space is being used.
2.  Find large files and folders quickly.
3.  Identify duplicate files without relying on filenames alone.
4.  Review proposed cleanup actions before anything is changed.
5.  Keep a local history of scans and compare results.

### Non-goals for the first release

-   Cloud synchronization or account systems.
-   Automatic deletion without explicit confirmation.
-   System-wide background monitoring.
-   Registry cleaning or claims that the application can safely optimize
    Windows.
-   Enterprise device management.
-   A complex plugin ecosystem.

------------------------------------------------------------------------

## 2. Confirmed technology stack

### Desktop and frontend

-   Tauri 2
-   React
-   TypeScript
-   Vite
-   MUI (Material UI) and MUI Icons
-   MUI theme with light and dark modes
-   React Router only if multiple top-level routes make it useful

Use MUI components and theme tokens consistently. Do not introduce a
second UI component library or Tailwind.

### Rust application core

-   Stable Rust toolchain
-   Tokio for asynchronous tasks where appropriate
-   Rayon for CPU-bound parallel work
-   BLAKE3 for content hashing
-   rusqlite for local SQLite persistence
-   serde / serde_json for serialization
-   thiserror or an equivalent typed error strategy
-   tracing for structured application logs

Use Tauri commands as a narrow boundary between the frontend and Rust.
Keep filesystem and analysis logic out of command handlers.

### Testing and quality

-   Rust unit and integration tests
-   Vitest
-   React Testing Library
-   cargo fmt --check
-   cargo clippy
-   Frontend lint and type checks
-   Tests for safety-critical file operations

### DevOps

-   Docker
-   Docker Compose
-   Jenkins Pipeline using a committed `Jenkinsfile`
-   GitHub repository and GitHub Releases
-   Linux Docker-based CI stages
-   Windows Jenkins agent for native Windows desktop packaging

Docker is for reproducible development and CI environments, not a
runtime dependency for end users. Tauri desktop builds require
platform-specific native toolchains. A Linux container cannot be assumed
to produce and validate a native Windows installer. Use a
Windows-capable Jenkins agent for Windows release artifacts.

------------------------------------------------------------------------

## 3. Functional scope

### 3.1 Directory scanning

-   Allow the user to select a directory through a native folder picker.
-   Scan recursively and report progress.
-   Support cancellation.
-   Record file and directory counts and total observed size.
-   Handle inaccessible files, broken links, and files disappearing
    during a scan without crashing.
-   Avoid following symbolic links by default; make the policy explicit.
-   Do not scan outside the user-selected root.
-   Keep the UI responsive during scans.

### 3.2 Storage analysis

-   Show total scanned size and file count.
-   Show largest files and largest directories.
-   Categorize common file types by extension.
-   Display a clear breakdown of file types and storage consumption.
-   Provide a treemap or other useful visualization if it can be
    implemented accessibly and reliably.
-   Clearly distinguish measured values from estimates or incomplete
    scans.

### 3.3 Duplicate detection

-   Find duplicate candidates by file size first.
-   Confirm duplicates using BLAKE3 content hashes.
-   Avoid hashing files that cannot be read.
-   Report duplicate groups, wasted space estimates, and file paths.
-   Do not automatically select files for deletion.
-   Treat hard links carefully so the application does not overstate
    reclaimable space.

### 3.4 Safe file management

-   Provide a review screen before moving or deleting files.
-   Prefer moving selected files to the operating system recycle
    bin/trash rather than permanent deletion.
-   Show the exact paths and count of affected files.
-   Require explicit confirmation for destructive actions.
-   Report partial failures and preserve an operation result log.
-   Never delete files as a side effect of scanning or duplicate
    detection.

### 3.5 Scan history

-   Store scan metadata and summarized results in SQLite.
-   Allow users to view previous scans.
-   Compare summary values between scans where meaningful.
-   Do not persist every file path indefinitely by default; document
    what is stored and provide a way to clear scan history.

### 3.6 User experience

-   Dashboard with a clear "scan a folder" primary action.
-   Scan progress, elapsed time, and cancellation.
-   Overview, large files, file types, duplicates, and history views.
-   Search and sorting for large-file and duplicate lists.
-   Empty, loading, error, partial-scan, and permission-denied states.
-   Light and dark themes.
-   Keyboard-accessible controls and sensible focus behavior.
-   No fake metrics or placeholder actions in the completed release.

------------------------------------------------------------------------

## 4. Architecture

Use a feature-oriented frontend and a layered Rust core.

``` text
disksage/
├── src/                         # React + TypeScript
│   ├── app/                     # App shell, routing, providers
│   ├── components/              # Shared UI components
│   ├── features/
│   │   ├── dashboard/
│   │   ├── scanner/
│   │   ├── large-files/
│   │   ├── file-types/
│   │   ├── duplicates/
│   │   └── history/
│   ├── theme/
│   └── main.tsx
├── src-tauri/
│   ├── capabilities/
│   ├── src/
│   │   ├── commands/            # Thin Tauri command adapters
│   │   ├── scanner/             # Traversal and scan orchestration
│   │   ├── analyzer/            # Aggregation and categorization
│   │   ├── duplicate/            # Candidate grouping and hashing
│   │   ├── storage/              # SQLite repositories and migrations
│   │   ├── operations/           # Safe move-to-trash workflows
│   │   ├── models/
│   │   ├── errors.rs
│   │   └── lib.rs
│   ├── tests/
│   └── Cargo.toml
├── docs/
├── scripts/
├── docker/
├── tests/                       # Frontend/integration support as needed
├── compose.yaml
├── Jenkinsfile
├── README.md
└── DISKSAGE_PROJECT_PLAN.md
```

The exact layout may be adjusted to match Tauri's generated project
structure, but responsibilities must remain separated.

### Data flow

1.  The React UI requests a scan through a Tauri command.
2.  Rust validates the requested root and starts a managed scan task.
3.  The scanner walks the selected directory and emits progress events.
4.  Rust aggregates metadata and persists the completed scan summary.
5.  The UI subscribes to progress events and requests results through
    typed commands.
6.  Duplicate detection runs as a separate cancellable operation.
7.  File operations require a separate user-confirmed command and return
    per-file outcomes.

### Boundary and safety rules

-   Do not expose arbitrary filesystem access through a generic frontend
    command.
-   Validate all paths and operation inputs in Rust.
-   Use Tauri capabilities with least privilege.
-   Do not accept a frontend-provided path as proof that it is safe.
-   Do not block the UI thread with scanning or hashing.
-   Avoid unbounded task spawning and unbounded event payloads.
-   Use typed request and response structures.
-   Keep errors actionable without leaking sensitive local path
    information into external services. DiskSage should not require
    external services.

------------------------------------------------------------------------

## 5. Milestones and acceptance criteria

A milestone is complete only when its acceptance criteria pass, its
tests are green, documentation is updated, and the work is committed. Do
not start the next milestone while the current one has unresolved
critical defects.

### M0 --- Repository and engineering foundation

**Deliverables** - Initialize Tauri 2, React, TypeScript, Vite, and
MUI. - Establish the Rust module structure and frontend feature
structure. - Add formatting, linting, type-checking, and test scripts. -
Add `.gitignore`, `.editorconfig`, and initial README. - Add Docker and
Compose foundations for reproducible CI tooling. - Document local
prerequisites and setup.

**Acceptance criteria** - Application starts in development mode. - A
production frontend build succeeds. - Rust project compiles. - Frontend
and Rust test commands run. - Docker Compose configuration validates. -
No unnecessary dependency or framework is introduced.

### M1 --- Desktop shell and Rust command boundary

**Deliverables** - Build the application shell and navigation. -
Implement MUI light/dark theme switching. - Add typed frontend wrappers
for Tauri commands. - Add a small Rust health/status command and
structured error model. - Configure Tauri permissions and capabilities
conservatively.

**Acceptance criteria** - Desktop application launches successfully. -
Navigation and theme switching work. - Frontend can call Rust and
display a typed response. - Permission configuration is documented. -
Unit tests cover command-adjacent core logic.

### M2 --- Filesystem scanner

**Deliverables** - Native directory picker. - Recursive scanner with
progress reporting. - Cancellation support. - File and directory
metadata collection. - Handling for permission errors, disappearing
files, and special files. - Scan result model and summary view.

**Acceptance criteria** - A user can scan a selected test directory. -
Progress updates are visible and the UI remains responsive. - A scan can
be cancelled. - Inaccessible entries are reported without aborting the
entire scan. - Tests cover nested directories, empty folders,
cancellation, and error cases. - Scanner does not escape the selected
root or follow symlinks by default.

### M3 --- Storage analysis and dashboard

**Deliverables** - Aggregate total size and file counts. - Largest files
and directories. - File extension categorization. - Storage breakdown
visualization. - Search, sorting, and useful empty/error states.

**Acceptance criteria** - Aggregates match known fixture-directory
totals. - Unknown extensions are grouped safely. - Large lists remain
usable. - UI labels distinguish incomplete scans from complete scans. -
Rust aggregation tests and frontend component tests pass.

### M4 --- Duplicate detection

**Deliverables** - Size-based candidate grouping. - BLAKE3 content
hashing for candidates. - Duplicate group UI with paths and sizes. -
Estimated reclaimable space calculation. - Cancellation and progress for
hashing.

**Acceptance criteria** - Same-content files with different names are
detected. - Same-size files with different content are not reported as
duplicates. - Unreadable files are handled safely. - Hard-link behavior
is documented and does not inflate reclaimable-space estimates. - Tests
cover identical files, different content, empty files, and hash
errors. - Detection never deletes or moves files.

### M5 --- Safe cleanup workflow

**Deliverables** - Explicit selection of files. - Review/confirmation
screen. - Move-to-trash/recycle-bin integration using a maintained
cross-platform approach. - Per-file operation outcomes. - Operation
history or clear result feedback.

**Acceptance criteria** - No file is moved or deleted without explicit
user confirmation. - The application uses the OS trash/recycle bin
rather than permanent deletion by default. - Partial failures are
reported accurately. - Invalid or stale paths are rejected safely. -
Tests cover validation and operation-result handling. -
Platform-specific behavior and limitations are documented.

### M6 --- SQLite persistence and scan history

**Deliverables** - SQLite database initialization and schema
migrations. - Persist scan summaries and metadata. - History screen and
scan comparison. - Clear-history action with confirmation. - Database
error handling.

**Acceptance criteria** - Scan history survives application restarts. -
Migrations work on a fresh database and an existing database. - Clearing
history does not modify scanned files. - Stored data is documented. -
Repository and migration tests pass.

### M7 --- Hardening, performance, and release readiness

**Deliverables** - Review memory use and responsiveness on large fixture
trees. - Add structured logging and diagnostic guidance. - Audit Tauri
capabilities and filesystem boundaries. - Add accessibility and
keyboard-navigation checks. - Finish README, screenshots, user guide,
and troubleshooting documentation. - Prepare application icons and
installer metadata.

**Acceptance criteria** - No known critical data-loss or path-boundary
defect remains. - Long scans remain cancellable and do not freeze the
UI. - Errors are understandable and recoverable where possible. - Clean
installation and first launch are verified. - All automated tests and
quality checks pass.

### M8 --- Docker and Jenkins CI/CD

**Deliverables** - Dockerfiles or purpose-specific CI images for Linux
checks. - Compose configuration for local CI dependencies and Jenkins
where useful. - Jenkins Pipeline with separate stages for frontend,
Rust, tests, and packaging. - Jenkins agent labels/capability
documentation. - Artifact archiving and release workflow. -
Windows-native packaging stage on a Windows agent.

**Suggested pipeline stages** 1. Checkout and toolchain verification. 2.
Frontend dependency installation. 3. Frontend lint, type-check, and
tests. 4. Rust formatting and Clippy. 5. Rust unit and integration
tests. 6. Linux build/package validation in Docker. 7. Windows native
build/package on a Windows agent. 8. Archive artifacts. 9. Publish
GitHub Release only for an explicitly tagged release and configured
credentials.

**Acceptance criteria** - Jenkins can run the pipeline from the
repository. - Pull-request or branch builds run checks without
publishing releases. - A tagged release can produce and archive
platform-appropriate artifacts. - Secrets are stored in Jenkins
Credentials, never committed. - Failed checks fail the pipeline. -
Docker is not required by end users to run DiskSage.

------------------------------------------------------------------------

## 6. Docker and Jenkins design

### Docker responsibilities

Use Docker for repeatable Linux CI checks and any supporting services
required by the pipeline. Keep images purpose-specific and pin major
toolchain versions. Prefer multi-stage builds where a custom CI image is
needed.

Do not containerize the desktop app as its normal distribution format.
Do not add PostgreSQL, Redis, or RabbitMQ: SQLite is sufficient for this
local-first application.

A Compose setup may provide a local Jenkins controller for learning and
repeatability, but document that a real deployment should use persistent
Jenkins data and appropriately isolated agents. Do not run untrusted
pull-request code on an agent that has release credentials.

### Jenkins responsibilities

The repository must contain a declarative `Jenkinsfile`. Pipeline stages
should be independently understandable and fail fast on quality gates.

Use: - Linux agent/container for frontend and Rust checks. - Windows
agent for Windows installers. - Jenkins credentials for GitHub release
authentication. - Archived artifacts for build inspection. - Tag-based
release publishing, not automatic publishing from every commit.

Document the required Jenkins plugins and agent prerequisites in
`docs/CI-CD.md`. Avoid depending on a large plugin collection when
standard Pipeline functionality is sufficient.

------------------------------------------------------------------------

## 7. Testing strategy

### Rust

-   Scanner traversal and boundary tests using temporary directories.
-   Cancellation and progress tests.
-   Aggregation tests with known expected totals.
-   Hashing and duplicate grouping tests.
-   Database migration and repository tests.
-   File-operation validation tests.
-   Platform-specific integration tests where practical.

### Frontend

-   Component tests for scan states and progress.
-   Tests for sorting, filtering, and selection.
-   Duplicate review and confirmation flow tests.
-   Error and empty-state tests.
-   Theme behavior tests.

### End-to-end/manual verification

Maintain a small fixture directory containing nested folders, duplicate
files, same-size non-duplicates, empty files, and filenames with Unicode
characters. Use it for repeatable manual checks.

Never use a real user directory as an automated test fixture. Do not
benchmark destructive operations against personal data.

------------------------------------------------------------------------

## 8. OpenCode working agreement

OpenCode should implement one milestone at a time and treat this
document as the source of truth.

For every milestone:

1.  Inspect the existing repository and current Git state before
    changing files.
2.  Read this plan and identify the current milestone and its acceptance
    criteria.
3.  Propose a concise implementation approach before making broad
    architectural changes.
4.  Implement complete, runnable functionality; do not leave fake
    buttons, placeholder handlers, or knowingly incomplete files.
5.  Add or update tests for behavior and edge cases.
6.  Run the relevant formatters, linters, type checks, tests, and
    builds.
7.  Fix failures caused by the changes before declaring completion.
8.  Update this plan and `docs/PROGRESS.md` with what changed, commands
    run, results, and known limitations.
9.  Summarize changed files, important decisions, test results, and any
    manual verification still required.
10. Do not commit unless explicitly instructed by the user for that
    milestone.

### Engineering constraints

-   Do not silently change the confirmed stack.
-   MUI is the UI component library; do not introduce Tailwind or
    shadcn.
-   Rust owns scanning, hashing, aggregation, persistence, and file
    operations.
-   Keep Tauri command handlers thin.
-   Avoid unnecessary abstractions and premature optimization.
-   Do not add features outside the agreed scope without explaining the
    value and cost first.
-   Do not claim cross-platform support unless it has been built and
    tested on the relevant platform.
-   Never perform destructive file operations without explicit user
    confirmation.
-   Keep dependencies purposeful and explain significant additions.
-   Prefer stable, maintained crates and pin toolchain versions where
    reproducibility requires it.

### Milestone completion report format

OpenCode should report:

-   Milestone completed.
-   Summary of functionality.
-   Files/modules changed.
-   Tests and commands executed.
-   Exact test/build results.
-   Manual verification performed.
-   Known limitations or deferred work.
-   Suggested Git commit message.

------------------------------------------------------------------------

## 9. Resume positioning

Once the project is genuinely complete, a suitable resume entry could
be:

**DiskSage --- Rust Desktop Disk Analyzer**\
Built a cross-platform desktop utility using Rust, Tauri 2, React,
TypeScript, and MUI to analyze disk usage, identify duplicate files
using BLAKE3 hashing, and provide safe file-management workflows.
Implemented cancellable filesystem scanning, SQLite-backed scan history,
and automated Docker/Jenkins CI pipelines for desktop release builds.

Only retain claims that are implemented and verified. In particular,
describe the project as cross-platform only after testing releases on
multiple operating systems.

------------------------------------------------------------------------

## 10. Definition of done

DiskSage is ready for a portfolio/resume release when:

-   Core scanning, analysis, duplicate detection, and safe cleanup work.
-   Scan history persists correctly.
-   The UI has polished loading, empty, error, and partial-result
    states.
-   Automated Rust and frontend checks pass.
-   Jenkins runs the committed pipeline successfully.
-   Docker-based CI checks are reproducible.
-   A native Windows installer is built and tested.
-   Documentation explains installation, usage, architecture, and CI/CD.
-   A tagged release includes usable artifacts and known limitations.
