# DiskSage

DiskSage is a cross-platform desktop disk analyzer built with Rust, Tauri 2, React,
TypeScript, Vite, and MUI. Rust owns filesystem and analysis logic while React handles
presentation.

This repository is currently at **M0 - Repository and engineering foundation**. Scanner
and analysis features are not implemented yet.

## Prerequisites

### Windows 10/11 (x64)

- [Rust](https://rustup.rs/) stable toolchain with the `x86_64-pc-windows-msvc` target
- Visual Studio 2022 Build Tools with **Desktop development with C++** (MSVC compiler and
  Windows SDK)
- Microsoft Edge WebView2 Runtime (included with current Windows 10/11 releases)
- [Bun](https://bun.sh/) 1.x as the JavaScript package manager
- Git
- Docker Desktop with Docker Compose, only for container-based checks

Linux development requires the Tauri system packages installed in
`docker/Dockerfile.ci`.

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

## Project structure

```text
src/                    React + TypeScript application
  app/                  Application shell and providers
  components/           Shared UI components
  features/             Feature-oriented UI modules
  theme/                MUI theme configuration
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
