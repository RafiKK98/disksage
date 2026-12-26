# DiskSage

DiskSage is a desktop disk analyzer built with Rust, Tauri 2, React, TypeScript, Vite, and
MUI. Rust owns filesystem and analysis logic while React handles presentation.

The initial target platform is Windows 10/11 (x64). Linux support will be evaluated later
and is not yet verified.

This repository is currently at **M6 - SQLite Persistence and Scan History**. The desktop shell, navigation, light/dark themes, typed Rust commands, read-only filesystem scanner, storage analysis dashboard, duplicate detection, safe trash-only cleanup, and SQLite-backed scan history persistence are implemented. After a completed, partial, or cancelled scan captures file sizes, the Duplicates page groups same-size candidates and confirms content matches with streaming BLAKE3 hashes. It presents confirmed duplicate groups, total and per-group reclaimable storage estimates, hard-link-aware counts, skipped-file issues, source-scan warnings, and search/sort controls, with distinct progress, cancellation, partial, empty, and error states. Duplicate files can be explicitly selected for cleanup, reviewed in a confirmation dialog, and moved to the operating system trash with progress, per-file outcomes, and refreshed duplicate and storage metrics. DiskSage never permanently deletes files and never falls back to permanent deletion when the system trash is unavailable. SQLite-backed scan history persists scan summaries, metadata, storage analysis, duplicate detection reports, and cleanup outcomes across application restarts under the Tauri app data directory with automatic versioned migrations, transactional repository safety, foreign key cascades, busy timeout handling, and pagination/filtering/sorting/clearing controls. Release hardening and packaging are not implemented yet.

## Prerequisites

### Windows 10/11 (x64)

- [Rust](https://rustup.rs/) stable toolchain with the `x86_64-pc-windows-msvc` target
- Visual Studio 2022 Build Tools with **Desktop development with C++** (MSVC compiler and
  Windows SDK)
- Microsoft Edge WebView2 Runtime (included with current Windows 10/11 releases)
- [Bun](https://bun.sh/) 1.x as the JavaScript package manager
- Git
- Docker Desktop with Docker Compose, only for container-based checks

The Linux CI image in `docker/Dockerfile.ci` installs the Tauri system packages needed to
run checks inside Docker. Native Linux desktop development is not yet verified.

Tauri permissions and the application command boundary are documented in
[`docs/PERMISSIONS.md`](docs/PERMISSIONS.md).

## Getting started

```powershell
bun install
bun run tauri dev
```

The Vite development server runs on `http://localhost:1420` and the Tauri desktop window
loads it automatically.

## Scripts

| Command                | Purpose                                            |
| ---------------------- | -------------------------------------------------- |
| `bun run dev`          | Start the Vite frontend only                       |
| `bun run tauri dev`    | Launch the desktop application in development mode |
| `bun run build`        | Type-check and build the frontend for production   |
| `bun run lint`         | Run ESLint                                         |
| `bun run format`       | Format files with Prettier                         |
| `bun run format:check` | Verify formatting                                  |
| `bun run typecheck`    | Type-check frontend and tooling configuration      |
| `bun run test`         | Run frontend tests with Vitest                     |
| `bun run test:watch`   | Run frontend tests in watch mode                   |
| `bun run check`        | Run frontend formatting, lint, types, tests, build |
| `bun run tauri build`  | Build desktop bundles for the current platform     |

Rust checks run from `src-tauri` or with `--manifest-path src-tauri/Cargo.toml`:

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --all-targets
```

## Docker Compose

The Compose setup provides a single Linux CI check container with Rust, Bun, and the Tauri
Linux build dependencies. It is intended for reproducible checks, not for running the
desktop application.

```powershell
docker compose config
docker compose run --rm ci
```

## Repository guidelines

Do not run project scaffolders or setup commands with force/overwrite flags in the
repository root. Existing project documentation such as `DISKSAGE_PROJECT_PLAN.md`,
`README.md`, and `docs/PROGRESS.md` must be preserved. The CI check script fails if those
required documents are missing.

## Project structure

```text
src/                    React + TypeScript application
  api/                  Typed Tauri command wrappers
  app/                  Application shell and providers
  components/           Shared UI components
  features/             Feature-oriented UI modules
  theme/                MUI theme configuration and persistence
src-tauri/              Rust application core
  src/commands/         Thin Tauri command adapters
  src/scanner/          Traversal and scan orchestration
  src/analyzer/         Aggregation and categorization
  src/duplicate/        Duplicate candidate grouping and hashing
  src/storage/          SQLite repositories and migrations
  src/operations/       Safe file-management workflows
  src/models/           Shared data models
  tests/                Rust integration tests
docker/                 CI container definitions
scripts/                Development and CI scripts
docs/                   Project documentation
```

See `DISKSAGE_PROJECT_PLAN.md` for the full product and milestone plan.
