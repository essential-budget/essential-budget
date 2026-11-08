param([ValidateSet('debug', 'release')][string]$Mode = 'debug')
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    & "$PSScriptRoot/windows-environment.ps1"
    $workspace = (Resolve-Path '../..').Path
    if (-not $env:CARGO_HOME) { throw 'Set CARGO_HOME to the isolated build directory.' }
    $registry = (Resolve-Path $env:CARGO_HOME).Path
    $env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$workspace=/essential-budget-source" + [char]31 + "--remap-path-prefix=$registry=/cargo-source"
    $env:CARGO_BUILD_JOBS = '2'
    & bun x --no-install vite build
    if ($LASTEXITCODE -ne 0) { throw 'Vite build failed.' }
    if ($Mode -eq 'debug') {
        & bun x --no-install tauri build --debug --features native-test --bundles msi --config src-tauri/tauri.windows.conf.json -- --locked
    } else {
        & bun x --no-install tauri build --bundles msi --config src-tauri/tauri.windows.conf.json -- --locked --no-default-features
    }
    if ($LASTEXITCODE -ne 0) { throw 'Windows native packaging failed.' }
} finally {
    Pop-Location
}
