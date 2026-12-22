# Progress

## M0 - Repository and engineering foundation

Status: implemented, awaiting approval before M1. Not committed.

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

### Deferred to later milestones

- Application shell, navigation, and light/dark theme switching (M1).
- Tauri commands and frontend command wrappers (M1).
- Scanner, analysis, duplicate detection, cleanup workflows, and SQLite persistence (M2-M6).
- Jenkins pipeline and release packaging (M8).

### Known limitations

- `scripts/ci-check.sh` has not been executed end-to-end inside the container yet because it
  operates on the bind-mounted workspace; the image build and toolchain availability were
  verified instead.
- The Tauri template icons remain in place; custom branding is deferred to M7.
