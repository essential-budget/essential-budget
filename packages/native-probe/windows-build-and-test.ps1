param([switch]$PhysicalRecoveryOnly)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-Location (Join-Path $PSScriptRoot '../..')
if ((Get-Location).Path -ne 'C:\work') { throw 'This fixture requires its isolated VM workspace.' }
if ([Environment]::OSVersion.Version.Build -lt 18362) { throw 'Windows 10 version 1903 or later is required.' }
& "$PSScriptRoot/windows-environment.ps1"
& node --version
& bun --version
if (-not $PhysicalRecoveryOnly) { & rustc --version }
& python --version
& bun install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw 'Frozen dependency installation failed.' }

# Use the native certificate store for acquisition, preserving TLS verification.
# Python checks the same pinned bytes and the complete extraction allowlist.
$pins = Get-Content (Join-Path $PSScriptRoot 'windows-toolchains.json') -Raw | ConvertFrom-Json
$archive = 'C:/tools/postgres.zip'
if (-not (Test-Path $archive)) {
    Invoke-WebRequest $pins.postgres.url -UseBasicParsing -OutFile $archive -TimeoutSec 300
}
if ((Get-FileHash $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $pins.postgres.sha256) {
    throw 'Database archive checksum mismatch.'
}
$manifestTool = Get-ChildItem 'C:/Program Files (x86)/Windows Kits/10/bin/*/x64/mt.exe' | Sort-Object FullName -Descending | Select-Object -First 1
if (-not $manifestTool) { throw 'The SDK manifest tool is unavailable.' }
if (Test-Path "$PSScriptRoot/src-tauri/resources/postgres") {
    & python packages/native-probe/prepare-postgres-windows.py --archive $archive --manifest-tool $manifestTool.FullName --verify-existing
} else {
    & python packages/native-probe/prepare-postgres-windows.py --archive $archive --manifest-tool $manifestTool.FullName
}
if ($LASTEXITCODE -ne 0) { throw 'Database acquisition or existing-resource verification failed.' }
& python packages/native-probe/verify-windows-resource-controls.py --archive $archive --manifest-tool $manifestTool.FullName
if ($LASTEXITCODE -ne 0) { throw 'Windows prepared-resource controls failed.' }
if ($PhysicalRecoveryOnly) {
    & "$PSScriptRoot/verify-windows-native.ps1" -PhysicalRecoveryOnly
    exit 0
}
& "$PSScriptRoot/build-probe-windows.ps1" debug
& "$PSScriptRoot/build-probe-windows.ps1" release
& cargo fmt --manifest-path packages/native-probe/src-tauri/Cargo.toml --check
if ($LASTEXITCODE -ne 0) { throw 'Cargo formatting failed.' }
& cargo test --manifest-path packages/native-probe/src-tauri/Cargo.toml --locked --lib
if ($LASTEXITCODE -ne 0) { throw 'Native unit tests failed.' }
& cargo clippy --manifest-path packages/native-probe/src-tauri/Cargo.toml --locked --features native-test --all-targets -- -D warnings
if ($LASTEXITCODE -ne 0) { throw 'Clippy failed.' }
& "$PSScriptRoot/verify-windows-native.ps1"
