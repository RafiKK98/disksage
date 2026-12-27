param(
    [string]$OutputDirectory = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Write-Utf8NoBom {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content
    )

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Get-Sha256Lower {
    param([Parameter(Mandatory = $true)][string]$Path)

    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Invoke-NativeCommand {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [Parameter(Mandatory = $true)][string]$Description
    )

    & $FilePath @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Description failed with exit code $LASTEXITCODE."
    }
}

if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -ne "AMD64") {
    throw "DiskSage Windows release packaging requires a 64-bit x64 Windows host."
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $RepoRoot

$CargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
if ((Test-Path -LiteralPath $CargoBin) -and (($env:Path -split ";") -notcontains $CargoBin)) {
    $env:Path = "$CargoBin;$env:Path"
}

foreach ($RequiredFile in @(".bun-version", ".rust-version", "package.json", "src-tauri\Cargo.toml", "src-tauri\tauri.conf.json")) {
    if (-not (Test-Path -LiteralPath $RequiredFile -PathType Leaf)) {
        throw "Required project file is missing: $RequiredFile"
    }
}

foreach ($Tool in @("bun", "rustc", "cargo")) {
    if (-not (Get-Command $Tool -ErrorAction SilentlyContinue)) {
        throw "Required tool is not on PATH: $Tool"
    }
}

$ExpectedBun = (Get-Content -LiteralPath ".bun-version" -Raw).Trim()
$ActualBun = ((& bun --version) | Out-String).Trim()
if ($LASTEXITCODE -ne 0) {
    throw "Unable to determine the Bun version."
}
if ($ActualBun -ne $ExpectedBun) {
    throw "Bun version mismatch: expected $ExpectedBun from .bun-version, found $ActualBun."
}

$ExpectedRust = (Get-Content -LiteralPath ".rust-version" -Raw).Trim()
$RustcVersionOutput = ((& rustc --version) | Out-String).Trim()
if ($LASTEXITCODE -ne 0) {
    throw "Unable to determine the rustc version."
}
$ActualRust = ($RustcVersionOutput -split "\s+")[1]
if ($ActualRust -ne $ExpectedRust) {
    throw "Rust version mismatch: expected $ExpectedRust from .rust-version, found $ActualRust."
}

$RustVerbose = ((& rustc -vV) | Out-String).Trim()
if ($LASTEXITCODE -ne 0) {
    throw "Unable to inspect the rustc host target."
}
if ($RustVerbose -notmatch "(?m)^host:\s+x86_64-pc-windows-msvc\s*$") {
    throw "Windows release packaging requires the x86_64-pc-windows-msvc Rust host target."
}

$CargoVersionOutput = ((& cargo --version) | Out-String).Trim()
if ($LASTEXITCODE -ne 0) {
    throw "Unable to determine the Cargo version."
}

$PackageConfig = Get-Content -LiteralPath "package.json" -Raw | ConvertFrom-Json
$TauriConfig = Get-Content -LiteralPath "src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json
$ProjectVersion = [string]$PackageConfig.version
$TauriVersion = [string]$TauriConfig.version
$ProductName = [string]$TauriConfig.productName
$BundleIdentifier = [string]$TauriConfig.identifier

if ([string]::IsNullOrWhiteSpace($ProjectVersion) -or [string]::IsNullOrWhiteSpace($ProductName)) {
    throw "package.json version and Tauri productName must be defined."
}
if ($ProjectVersion -ne $TauriVersion) {
    throw "Version mismatch between package.json ($ProjectVersion) and src-tauri/tauri.conf.json ($TauriVersion)."
}

if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
    $StageDir = Join-Path $RepoRoot "artifacts\windows"
}
else {
    $StageDir = [System.IO.Path]::GetFullPath($OutputDirectory)
}

if (Test-Path -LiteralPath $StageDir) {
    Remove-Item -LiteralPath $StageDir -Recurse -Force
}
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

$ExecutableName = "disksage.exe"
$ExecutablePath = Join-Path $RepoRoot "src-tauri\target\release\$ExecutableName"
$InstallerName = "${ProductName}_${ProjectVersion}_x64-setup.exe"
$InstallerPath = Join-Path $RepoRoot "src-tauri\target\release\bundle\nsis\$InstallerName"

foreach ($ArtifactName in @($ExecutableName, $InstallerName)) {
    if ($ArtifactName -notmatch "^[A-Za-z0-9._-]+$") {
        throw "Release artifact name contains unsupported characters: $ArtifactName"
    }
}

$BuildSucceeded = $false
try {
    $env:CI = "true"
    Write-Host "Toolchains: Bun $ActualBun; $RustcVersionOutput; $CargoVersionOutput"
    Write-Host "Expected Windows release: $ProductName $ProjectVersion ($BundleIdentifier)"

    Invoke-NativeCommand -FilePath "bun" -Arguments @("install", "--frozen-lockfile") -Description "Frozen dependency installation"
    Invoke-NativeCommand -FilePath "bun" -Arguments @("run", "tauri", "build") -Description "Tauri Windows release build"

    foreach ($Artifact in @(
            @{ Name = $ExecutableName; Path = $ExecutablePath; Kind = "application" },
            @{ Name = $InstallerName; Path = $InstallerPath; Kind = "installer" }
        )) {
        if (-not (Test-Path -LiteralPath $Artifact.Path -PathType Leaf)) {
            throw "Expected Windows release artifact was not produced: $($Artifact.Path)"
        }
        $SourceItem = Get-Item -LiteralPath $Artifact.Path
        if ($SourceItem.Length -le 0) {
            throw "Windows release artifact is empty: $($Artifact.Path)"
        }
        Copy-Item -LiteralPath $Artifact.Path -Destination (Join-Path $StageDir $Artifact.Name) -Force
    }

    $VersionOutput = ((& rustc -vV) | Out-String).Trim()
    $RustHost = ($VersionOutput -split "`n" | Where-Object { $_ -match "^host:" } | Select-Object -First 1).Trim()
    if ([string]::IsNullOrWhiteSpace($RustHost)) {
        throw "Unable to determine the rustc host target for release metadata."
    }

    $GitCommit = $env:GIT_COMMIT
    if ([string]::IsNullOrWhiteSpace($GitCommit) -and (Get-Command "git" -ErrorAction SilentlyContinue)) {
        $GitCommitCandidate = ((& git rev-parse HEAD 2>$null) | Out-String).Trim()
        if ($LASTEXITCODE -eq 0 -and $GitCommitCandidate -match "^[0-9a-fA-F]{7,64}$") {
            $GitCommit = $GitCommitCandidate.ToLowerInvariant()
        }
    }

    $ReleaseTag = $null
    if (-not [string]::IsNullOrWhiteSpace($env:RELEASE_TAG) -and $env:RELEASE_TAG -match "^v[0-9A-Za-z][0-9A-Za-z._-]*$") {
        $ReleaseTag = $env:RELEASE_TAG
    }

    $BuildMetadata = $null
    if (-not [string]::IsNullOrWhiteSpace($env:BUILD_TAG) -or -not [string]::IsNullOrWhiteSpace($env:BUILD_NUMBER)) {
        $BuildMetadata = [ordered]@{
            system      = "jenkins"
            buildTag    = if ([string]::IsNullOrWhiteSpace($env:BUILD_TAG)) { $null } else { $env:BUILD_TAG }
            buildNumber = if ([string]::IsNullOrWhiteSpace($env:BUILD_NUMBER)) { $null } else { $env:BUILD_NUMBER }
            jobName     = if ([string]::IsNullOrWhiteSpace($env:JOB_NAME)) { $null } else { $env:JOB_NAME }
        }
    }
    else {
        $BuildMetadata = [ordered]@{
            system = "local"
        }
    }

    $StagedExecutable = Join-Path $StageDir $ExecutableName
    $StagedInstaller = Join-Path $StageDir $InstallerName
    $ExecutableHash = Get-Sha256Lower -Path $StagedExecutable
    $InstallerHash = Get-Sha256Lower -Path $StagedInstaller

    $ChecksumContent = "$ExecutableHash  $ExecutableName`n$InstallerHash  $InstallerName`n"
    Write-Utf8NoBom -Path (Join-Path $StageDir "SHA256SUMS.txt") -Content $ChecksumContent

    $ExecutableSignature = (Get-AuthenticodeSignature -LiteralPath $StagedExecutable).Status.ToString()
    $InstallerSignature = (Get-AuthenticodeSignature -LiteralPath $StagedInstaller).Status.ToString()

    $Metadata = [ordered]@{
        schemaVersion    = 1
        project          = "DiskSage"
        productName      = $ProductName
        version          = $ProjectVersion
        platform         = "windows"
        architecture     = "x64"
        bundleIdentifier = $BundleIdentifier
        builtAtUtc       = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        build            = $BuildMetadata
        source           = [ordered]@{
            gitCommit  = if ([string]::IsNullOrWhiteSpace($GitCommit)) { $null } else { $GitCommit }
            releaseTag = $ReleaseTag
        }
        toolchains       = [ordered]@{
            bun      = $ActualBun
            rustc    = $RustcVersionOutput
            cargo    = $CargoVersionOutput
            rustHost = $RustHost
        }
        files            = @(
            [ordered]@{
                name             = $ExecutableName
                role             = "portable-executable"
                sizeBytes        = (Get-Item -LiteralPath $StagedExecutable).Length
                sha256           = $ExecutableHash
                authenticode     = $ExecutableSignature
            },
            [ordered]@{
                name             = $InstallerName
                role             = "nsis-installer"
                sizeBytes        = (Get-Item -LiteralPath $StagedInstaller).Length
                sha256           = $InstallerHash
                authenticode     = $InstallerSignature
            }
        )
    }

    $MetadataJson = ($Metadata | ConvertTo-Json -Depth 6) -replace "`r`n", "`n"
    Write-Utf8NoBom -Path (Join-Path $StageDir "build-metadata.json") -Content "$MetadataJson`n"

    $BuildSucceeded = $true
    Write-Host "Windows release artifacts staged at $StageDir"
    Get-ChildItem -LiteralPath $StageDir -File | Sort-Object Name | ForEach-Object {
        Write-Host ("  {0} ({1} bytes)" -f $_.Name, $_.Length)
    }
}
finally {
    if (-not $BuildSucceeded -and (Test-Path -LiteralPath $StageDir)) {
        Remove-Item -LiteralPath $StageDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
