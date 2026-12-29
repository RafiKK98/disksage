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

### Dedicated Linux Inbound Agent (Compose)

`docker/Dockerfile.jenkins-agent` builds a dedicated non-root agent based on the official Java 21
`jenkins/inbound-agent:3398.v6017b_7079644-2-jdk21` image. It includes Bun `1.4.5`, Rust `1.100.1`
with `rustfmt` and `clippy`, Git, curl, GNU awk, Docker CLI `29.10.2`, Docker Compose `v5.8.1`, and
the Linux Tauri build dependencies needed by the Jenkins stages.

Configure the Jenkins node with:

- **Agent name**: `disksage-linux`
- **Labels**: `linux`
- **Remote root directory**: `/home/jenkins/agent`
- **Launch method**: inbound agent with WebSocket enabled

The Compose `linux-agent` service joins the `jenkins` profile, starts after the Jenkins controller,
uses inbound WebSocket to `http://jenkins:8080`, and publishes no ports. It mounts
`/var/run/docker.sock` and runs as UID `1000` (`jenkins`) with supplemental group access
(`DOCKER_SOCKET_GID`, default `0` for Docker Desktop's `root:root` `660` socket). On native Linux,
set `DOCKER_SOCKET_GID` to the socket's host group ID.

Set the Jenkins node secret in an environment variable; never commit or print it:

```powershell
$env:JENKINS_AGENT_SECRET = "<secret from the disksage-linux Jenkins node>"
docker compose --profile jenkins build linux-agent
docker compose --profile jenkins up -d linux-agent
```

```bash
export JENKINS_AGENT_SECRET='<secret from the disksage-linux Jenkins node>'
docker compose --profile jenkins build linux-agent
docker compose --profile jenkins up -d linux-agent
```

Check status and logs:

```powershell
docker compose --profile jenkins ps
docker compose --profile jenkins logs -f linux-agent
```

Stop only the agent without removing the Jenkins controller data:

```powershell
docker compose --profile jenkins stop linux-agent
```

### Pipeline Parameters

- `RUN_WINDOWS_PACKAGE` (boolean, default `true`): Triggers native Windows build and NSIS installer packaging.
- `PUBLISH_GITHUB_RELEASE` (boolean, default `false`): Gated release publishing step.
- `GITHUB_REPOSITORY` (string, default `RafiKK98/disksage`): Target repository slug.
- `GITHUB_CREDENTIALS_ID` (string, default `github-disksage-release`): Jenkins secret text credential ID containing a fine-grained GitHub personal access token with contents:write permissions.

### Missing Windows Agent Behavior

If no online Windows agent matches the label within `WINDOWS_AGENT_WAIT_SECONDS` (30 seconds), the pipeline marks the Windows stage as **Unstable**, preserves Linux test results, skips publishing, and adds a clear status description.
