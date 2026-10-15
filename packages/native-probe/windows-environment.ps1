# Process-local paths for the disposable VM toolchain.
$env:CARGO_HOME = 'C:\cargo'
$env:RUSTUP_HOME = 'C:\rustup'
$env:PATH = 'C:\cargo\bin;C:\tools\node\node-v22.22.3-win-x64;C:\tools\bun\bun-windows-x64;C:\tools\python;' + $env:PATH
$env:VSLANG = '1033'
$env:VSCMD_SKIP_SENDTELEMETRY = '1'

$locator = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$installation = & $locator -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if ($LASTEXITCODE -ne 0 -or -not $installation) { throw 'MSVC build tools are unavailable.' }
$environmentScript = Join-Path $installation 'Common7/Tools/VsDevCmd.bat'
$environment = & cmd.exe /s /c "`"$environmentScript`" -arch=amd64 -host_arch=amd64 >nul && set"
if ($LASTEXITCODE -ne 0) { throw 'MSVC environment setup failed.' }
foreach ($entry in $environment) {
    $pair = $entry -split '=', 2
    if ($pair.Count -eq 2 -and $pair[0]) { Set-Item -Path "Env:$($pair[0])" -Value $pair[1] }
}
