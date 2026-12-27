# DiskSage

DiskSage is a local-first desktop disk analyzer built with Rust, Tauri 2, React, TypeScript,
Vite, and MUI. Rust owns filesystem access, analysis, duplicate hashing, safe trash-only
cleanup, and SQLite history; React owns presentation and calls a small validated command
surface.

The verified target platform is **Windows 10/11 (x64)**. Linux checks run in the Docker CI
image, but native Linux/macOS desktop builds and packages are not yet verified.

The repository is at **M7 - Hardening, Performance, and Release Readiness**. Implemented
capabilities:

- Read-only folder scanning with progress, cancellation, issue reporting, and bounded previews.
- Storage dashboard with summaries, category breakdown, top extensions, largest files, and
  largest directories; large ranked lists are maintained with bounded top-K selection.
- Exact duplicate detection using size grouping followed by streaming BLAKE3 hashing, with
  hard-link-aware reclaim estimates and capped result payloads.
- Explicit duplicate selection, confirmation, and cleanup that moves only validated regular
  files to the operating system trash/recycle bin. DiskSage never permanently deletes files
  and never falls back to permanent deletion.
- SQLite-backed scan history with versioned migrations, transactional writes, generation
  guards, pagination/filtering/sorting, detail views, and confirmed history clearing that does
  not touch scanned files.
- Exchange of scan, duplicate, and cleanup events with persistence warnings, structured Rust
  logging, strict CSP + `freezePrototype`, least-privilege Tauri capabilities, custom icons,
  and a Windows NSIS installer.
- Accessibility and keyboard checks (landmarks, heading order, labeled controls, keyboard
  navigation, and automated axe checks) plus a large-fixture performance probe.

![DiskSage overview](docs/screenshots/overview.png)

## Documentation

- [User Guide](docs/USER_GUIDE.md): installation, workflows, interpretation of results, and safety.
- [Troubleshooting](docs/TROUBLESHOOTING.md): diagnostics, logging, recovery, and known limitations.
- [Permissions and security boundaries](docs/PERMISSIONS.md): Tauri capability, CSP, filesystem,
  and storage boundaries.
- [Milestone progress](docs/PROGRESS.md): implementation and verification record.
- [CI/CD pipeline](docs/CI-CD.md): Docker CI, Jenkins setup, agent separation, and release workflow.
- [Project plan](DISKSAGE_PROJECT_PLAN.md): full architecture and milestone roadmap.
- [Screenshots](docs/screenshots/): captures from the installed release build.

## Prerequisites

### Windows 10/11 (x64)

- [Rust](https://rustup.rs/) stable toolchain with the `x86_64-pc-windows-msvc` target
- Visual Studio 2022 Build Tools with **Desktop development with C++** (MSVC compiler and
  Windows SDK)
- Microsoft Edge WebView2 Runtime (included with current Windows 10/11 releases; the
  installer can download the bootstrapper if missing)
- [Bun](https://bun.sh/) 1.x as the JavaScript package manager
- Git
- Docker Desktop with Docker Compose, only for container-based checks

## Getting started

```powershell
bun install
bun run tauri dev
```

The Vite development server runs on `http://localhost:1420` and the Tauri desktop window
loads it automatically using the development CSP.

## Build and install a Windows release

```powershell
bun run tauri build
```

This builds the release executable and Windows NSIS installer:

- `src-tauri/target/release/disksage.exe`
- `src-tauri/target/release/bundle/nsis/DiskSage_0.1.0_x64-setup.exe`

The installer is per-user (`currentUser`) with a DiskSage Start Menu folder, bundled
application icons, publisher/copyright/description metadata, and a silent WebView2
bootstrapper download option. The current installer is **not code-signed**; Windows
SmartScreen may warn until a trusted signing certificate is configured. See the
[Troubleshooting guide](docs/TROUBLESHOOTING.md#installer-warnings) for details.

## Scripts

| Command                | Purpose                                                |
| ---------------------- | ------------------------------------------------------ |
| `bun run dev`          | Start the Vite frontend only                           |
| `bun run tauri dev`    | Launch the desktop application in development mode     |
| `bun run build`        | Type-check and build the frontend for production       |
| `bun run lint`         | Run ESLint                                             |
| `bun run format`       | Format files with Prettier                             |
| `bun run format:check` | Verify formatting                                      |
| `bun run typecheck`    | Type-check frontend and tooling configuration          |
| `bun run test`         | Run frontend tests with Vitest                         |
| `bun run test:watch`   | Run frontend tests in watch mode                       |
| `bun run check`        | Run frontend formatting, lint, types, tests, and build |
| `bun run tauri build`  | Build the release app and Windows NSIS installer       |

Rust checks run from `src-tauri` or with `--manifest-path src-tauri/Cargo.toml`:

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --all-targets
```

A reusable large-fixture probe creates 10,000 temporary files, verifies scan/analysis/duplicate
counts, cancellation, and prints timings:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --test large_fixture -- --ignored --nocapture
```

## Docker Compose & CI/CD

The Compose setup provides a reproducible Linux CI check container (`docker/Dockerfile.ci`) pinned to **Rust 1.100.1** and **Bun 1.4.5**, running linting, formatting, type checking, frontend/Rust tests, and production build checks.

```powershell
docker compose config
docker compose run --rm ci
```

For Jenkins CI/CD pipeline details, declarative stages, agent requirements, and GitHub Release automation, see [CI/CD Documentation](docs/CI-CD.md).

## Local data and diagnostics

- History database: `%APPDATA%\com.disksage.desktop\disksage.db` on Windows (with SQLite WAL
  sidecar files while in use). Override nothing from the frontend; the Rust backend resolves
  the app data directory.
- Logs are written to stderr by default at `warn` level for dependencies and `info` for
  DiskSage. Set `RUST_LOG` (for example `RUST_LOG=info` or `RUST_LOG=debug`) to adjust output.
- Clearing history removes stored scan records only; scanned files and the OS trash are never
  changed by that action.

## Repository guidelines

Do not run project scaffolders or setup commands with force/overwrite flags in the
repository root. Existing project documentation such as `DISKSAGE_PROJECT_PLAN.md`,
`README.md`, and `docs/PROGRESS.md` must be preserved. The CI check script fails if those
required documents are missing.

## Project structure

```text
src/                    React + TypeScript application
  api/                  Typed Tauri command/event wrappers and payload validation
  app/                  Application shell, navigation, and providers
  components/           Shared UI components
  features/             Feature-oriented UI modules
  test/                 Test setup and accessibility helpers
  theme/                MUI theme configuration and persistence
src-tauri/              Rust application core
  src/commands/         Thin Tauri command adapters
  src/scanner/          Traversal, orchestration, sessions, and cancellation
  src/analyzer/         Bounded aggregation and categorization
  src/duplicate/        Duplicate candidate grouping and streaming BLAKE3 hashing
  src/storage/          SQLite database, migrations, and repository
  src/operations/       Safe cleanup and OS trash integration
  src/models/           Shared data models
  tests/                Rust integration tests and performance probe
  capabilities/         Tauri capability permissions
  tauri.conf.json       Application security, bundle, and installer configuration
docker/                 CI container definitions
scripts/                Development and CI scripts
docs/                   Project documentation and release screenshots
```

## Known limitations

- Only Windows 10/11 x64 is verified for packaging and desktop runtime. Non-Windows builds
  have not been validated for release.
- The installer is unsigned and does not include auto-updates.
- History detail is read-only; restoring a historical scan into the live provider is not
  supported.
- The production frontend bundle is currently emitted as one main chunk with a Vite size
  warning; it remains within local desktop loading expectations, but route-level code
  splitting is future optimization work.
