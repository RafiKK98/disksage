#!/usr/bin/env bash
set -euo pipefail

for required_file in DISKSAGE_PROJECT_PLAN.md README.md docs/PROGRESS.md; do
    if [ ! -f "$required_file" ]; then
        echo "Required project documentation is missing: $required_file" >&2
        exit 1
    fi
done

bun install --frozen-lockfile
bun run format:check
bun run lint
bun run typecheck
bun run test
bun run build

cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --all-features -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --all-targets
