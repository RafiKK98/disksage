# DiskSage Continuous Integration & Deployment (CI/CD)

DiskSage M8 implements a robust, reproducible Docker and Jenkins CI/CD architecture designed with strict platform separation, explicit toolchain pinning, and secure release gating.

---

## 1. Architecture Overview

- **Linux Agent (`linux && x64`)**: Runs frontend dependency checks, linting, typechecking, Vitest frontend tests, Rust formatting (cargo fmt), Clippy with `-D warnings`, Rust tests, production frontend build, and Docker CI validation.
- **Windows Agent (`windows && x64`)**: Executes native Windows compilation (`bun run tauri build`), creates the unsigned portable executable and NSIS currentUser installer, computes SHA256 checksums, signs metadata, and stages artifacts (`artifacts/windows/`).
- **Isolation & Reproducibility**:
  - Linux CI executes in a pinned multi-stage Docker container (`docker/Dockerfile.ci`) built from `rust:1.100.1-bookworm` and `oven/bun:1.4.5`.
  - Compose builds use unique project scopes and named volumes to ensure reproducible validation.
  - Windows release packaging runs natively on Windows without cross-compilation hazards.

---

## 2. Pinned Toolchain Versions

- **Bun**: `1.4.5` (defined in `.bun-version`, `package.json`, and Dockerfile)
- **Rust / Cargo**: `1.100.1` (`x86_64-pc-windows-msvc` for Windows, Debian bookworm for Linux; defined in `.rust-version` and Dockerfile)

---

## 3. Local Validation Workflow

### Run Linux CI Check in Docker

```bash
docker compose build ci
docker compose run --rm ci
```

### Run Windows Release Packaging Locally (Windows Host)

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\windows-release.ps1
```

Staged artifacts and checksums will be placed in `artifacts/windows/`.

---

## 4. Jenkins Pipeline (`Jenkinsfile`)

### Prerequisites & Agent Setup

1. **Jenkins Controller**: 2.580.3+ LTS with Java 21, Pipeline (workflow-aggregator), Git, and Credentials Binding plugins installed.
2. **Linux Agent**: Labeled `linux` (and `x64`), equipped with Bash, Git, Docker Engine + Compose v2, curl, Bun `1.4.5`, and Rust `1.100.1` (rustfmt, clippy).
3. **Windows Agent**: Labeled `windows` (and `x64`), equipped with PowerShell 5.1+, Git, Bun `1.4.5`, Rust `1.100.1` MSVC, and Visual Studio Build Tools.

### Pipeline Parameters

- `RUN_WINDOWS_PACKAGE` (boolean, default `true`): Triggers native Windows build and NSIS installer packaging.
- `PUBLISH_GITHUB_RELEASE` (boolean, default `false`): Gated release publishing step.
- `GITHUB_REPOSITORY` (string, default `RafiKK98/disksage`): Target repository slug.
- `GITHUB_CREDENTIALS_ID` (string, default `github-disksage-release`): Jenkins secret text credential ID containing a fine-grained GitHub personal access token with contents:write permissions.

### Missing Windows Agent Behavior

If no online Windows agent matches the label within `WINDOWS_AGENT_WAIT_SECONDS` (30 seconds), the pipeline marks the Windows stage as **Unstable**, preserves Linux test results, skips publishing, and adds a clear status description.
