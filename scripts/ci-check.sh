#!/usr/bin/env bash
set -euo pipefail

for required_file in DISKSAGE_PROJECT_PLAN.md README.md docs/PROGRESS.md docs/CI-CD.md; do
    if [ ! -f "$required_file" ]; then
        echo "Required project documentation is missing: $required_file" >&2
        exit 1
    fi
done

echo "== Verify pinned toolchains =="
for tool in bun rustc cargo; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        echo "Required tool is not on PATH: $tool" >&2
        exit 1
    fi
done

expected_bun="$(tr -d '[:space:]' < .bun-version)"
actual_bun="$(bun --version)"
if [ "$actual_bun" != "$expected_bun" ]; then
    echo "Bun version mismatch: expected $expected_bun from .bun-version, found $actual_bun" >&2
    exit 1
fi

expected_rust="$(tr -d '[:space:]' < .rust-version)"
actual_rust="$(rustc --version | awk '{print $2}')"
if [ "$actual_rust" != "$expected_rust" ]; then
    echo "Rust version mismatch: expected $expected_rust from .rust-version, found $actual_rust" >&2
    exit 1
fi

rustc --version
cargo --version
rustfmt --version
cargo clippy --version
bun --version

echo "== Install frozen frontend dependencies =="
bun install --frozen-lockfile

echo "== Frontend checks and production build =="
bun run format:check
bun run lint
bun run typecheck
bun run test
bun run build

echo "== Rust formatting, Clippy, and tests =="
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets --all-features -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked --all-targets
