$ErrorActionPreference = 'Stop'
$project = Join-Path $PSScriptRoot 'src-tauri'
$expected = @(Get-Content (Join-Path $PSScriptRoot 'postgres.windows.files'))
if ($expected.Count -ne 50) { throw 'Unexpected Windows native resource inventory.' }
$manifestTool = Get-ChildItem 'C:/Program Files (x86)/Windows Kits/10/bin/*/x64/mt.exe' | Sort-Object FullName -Descending | Select-Object -First 1
if (-not $manifestTool) { throw 'The SDK manifest tool is unavailable.' }
$systemLibraries = @('ADVAPI32.dll', 'CRYPT32.dll', 'KERNEL32.dll', 'MSVCP140.dll', 'SHELL32.dll',
    'Secur32.dll', 'USER32.dll', 'VCRUNTIME140.dll', 'WLDAP32.dll', 'WS2_32.dll', 'bcrypt.dll', 'msvcrt.dll',
    'api-ms-win-crt-convert-l1-1-0.dll', 'api-ms-win-crt-environment-l1-1-0.dll',
    'api-ms-win-crt-filesystem-l1-1-0.dll', 'api-ms-win-crt-heap-l1-1-0.dll',
    'api-ms-win-crt-locale-l1-1-0.dll', 'api-ms-win-crt-math-l1-1-0.dll',
    'api-ms-win-crt-multibyte-l1-1-0.dll', 'api-ms-win-crt-runtime-l1-1-0.dll',
    'api-ms-win-crt-stdio-l1-1-0.dll', 'api-ms-win-crt-string-l1-1-0.dll',
    'api-ms-win-crt-time-l1-1-0.dll', 'api-ms-win-crt-utility-l1-1-0.dll')
$tree = & cargo tree --manifest-path "$project/Cargo.toml" --locked --offline --no-default-features --edges normal
if ($LASTEXITCODE -ne 0 -or ($tree -join "`n") -match 'tauri-plugin-wdio') { throw 'Release dependency check failed.' }
$count = 0
foreach ($mode in @('debug', 'release')) {
    $packages = @(Get-ChildItem "$project/target/$mode/bundle/msi/*.msi")
    if ($packages.Count -ne 1) { throw 'Expected exactly one Windows package per mode.' }
    $directory = Join-Path 'C:/work/.local' ("eb package " + [char]0xe1 + '-' + [guid]::NewGuid().ToString())
    New-Item $directory -ItemType Directory -Force | Out-Null
    $extracted = $false
    try {
        & "$PSScriptRoot/extract-windows-package.ps1" -Package $packages[0].FullName -Destination $directory
        $extracted = $true
        $binaries = @(Get-ChildItem $directory -Recurse -File -Filter 'essential-budget-native-probe.exe')
        if ($binaries.Count -ne 1) { throw 'Expected exactly one packaged application.' }
        $binary = $binaries[0]
        $resources = Join-Path $binary.DirectoryName 'postgres'
        & python "$PSScriptRoot/prepare-postgres-windows.py" --archive C:/tools/postgres.zip --manifest-tool $manifestTool.FullName --verify-existing --output $resources
        if ($LASTEXITCODE -ne 0) { throw 'Packaged database resources differ from pinned prepared bytes.' }
        $files = @(Get-ChildItem "$resources/bin", "$resources/lib" -Recurse -File)
        $names = @($files | ForEach-Object { $_.FullName.Substring($resources.Length + 1).Replace('\', '/') })
        if ($files.Count -ne 50 -or (Compare-Object $expected $names)) { throw 'Windows resource inventory mismatch.' }
        $bundled = @($files | Where-Object DirectoryName -eq "$resources\bin" | ForEach-Object Name)
        foreach ($file in $files) {
            if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Native resources must not be symlinks.' }
            $headers = & dumpbin.exe /headers $file.FullName
            if ($LASTEXITCODE -ne 0 -or ($headers -join "`n") -notmatch '8664 machine \(x64\)') {
                throw 'Unexpected Windows database architecture.'
            }
            $dependencies = & dumpbin.exe /dependents $file.FullName
            if ($LASTEXITCODE -ne 0) { throw 'Windows dependency inspection failed.' }
            foreach ($line in $dependencies) {
                if ($line -match '^\s+([\w.-]+\.(?:dll|exe))\s*$') {
                    if ($Matches[1] -notin $systemLibraries -and $Matches[1] -notin $bundled) {
                        throw 'Unexpected Windows native dependency.'
                    }
                }
            }
        }
        foreach ($file in Get-ChildItem $directory -Recurse -File) {
            # Installer diagnostics describe the test environment, not package content.
            if ($file.FullName -eq (Join-Path $directory 'msi-extract.log')) { continue }
            $contents = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($file.FullName))
            $pathPattern = '(?:/Users/|/home/|[A-Za-z]:\\Users\\)[^\s\x00/\\]+[/\\]'
            # PE resources may store ASCII path characters as UTF-16 code units.
            $withoutNulls = $contents.Replace([string][char]0, '')
            if ($contents -match $pathPattern -or $withoutNulls -match $pathPattern) {
                throw 'A Windows package embeds a home-directory path; no path printed.'
            }
            $count++
        }
        if ($mode -eq 'release') {
            $contents = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($binary.FullName))
            if ($contents -match 'TAURI_WEBDRIVER_PORT|/wdio/eval|EB_NATIVE_PROBE_ROOT') { throw 'Release contains a test capability.' }
            $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
            $listener.Start()
            $port = $listener.LocalEndpoint.Port
            $listener.Stop()
            $env:TAURI_WEBDRIVER_PORT = [string]$port
            $child = Start-Process $binary.FullName -PassThru
            try {
                Start-Sleep -Seconds 2
                if ($child.HasExited) { throw 'Release application exited before validation.' }
                $connection = [Net.Sockets.TcpClient]::new()
                try {
                    try { [void]$connection.ConnectAsync('127.0.0.1', $port).Wait(2000) } catch { }
                    if ($connection.Connected) { throw 'Unexpected release driver listener.' }
                } finally { $connection.Dispose() }
            } finally {
                if (-not $child.HasExited) { $child.Kill(); $child.WaitForExit() }
                Remove-Item Env:TAURI_WEBDRIVER_PORT
            }
        }
    } finally {
        # This unique extraction directory is created by this invocation only.
        if ($extracted) { Remove-Item $directory -Recurse -Force }
    }
}
Write-Host "Windows package inspection passed for $count files; release driver is absent."
