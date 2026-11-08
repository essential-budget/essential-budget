param([switch]$PhysicalRecoveryOnly)
$ErrorActionPreference = 'Stop'
if (-not $PhysicalRecoveryOnly -and ([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0 -or -not [Environment]::UserInteractive)) {
    throw 'Packaged desktop verification requires an interactive Windows session.'
}
& "$PSScriptRoot/windows-environment.ps1"
Set-Location (Join-Path $PSScriptRoot '../..')
# Build tooling and runtime acquisition finish before this VM-wide egress rule.
# Keep only loopback and the IAP management range reachable during the proof.
$address = (Resolve-DnsName example.com -Type A | Where-Object IPAddress | Select-Object -First 1).IPAddress
$positive = [Net.Sockets.TcpClient]::new()
try {
    if (-not $positive.ConnectAsync($address, 443).Wait(10000) -or -not $positive.Connected) {
        throw 'Outbound positive control did not connect within its bound.'
    }
} finally { $positive.Dispose() }
$rule = 'eb-native-offline-' + [guid]::NewGuid().ToString()
try {
    New-NetFirewallRule -Name $rule -DisplayName $rule -Direction Outbound -Action Block -Profile Any -RemoteAddress @(
        '0.0.0.0-35.235.239.255', '35.236.0.0-126.255.255.255', '128.0.0.0-255.255.255.255',
        '::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff') | Out-Null
    $negative = [Net.Sockets.TcpClient]::new()
    try {
        $connection = $negative.ConnectAsync($address, 443)
        try { [void]$connection.Wait(5000) } catch { }
        if ($negative.Connected) { throw 'Outbound isolation control unexpectedly connected.' }
    } finally { $negative.Dispose() }
    if (-not $PhysicalRecoveryOnly) {
        & "$PSScriptRoot/verify-windows-packages.ps1"
        & bun run --cwd packages/native-probe probe:native
        if ($LASTEXITCODE -ne 0) { throw 'Packaged Windows native scenario failed.' }
    }
    $repetitions = 3
    for ($iteration = 1; $iteration -le $repetitions; $iteration++) {
        Write-Host "Physical recovery iteration $iteration of $repetitions."
        & bun run probe:physical-recovery
        if ($LASTEXITCODE -ne 0) { throw 'Windows physical backup and recovery proof failed.' }
    }
} finally {
    Get-NetFirewallRule -Name $rule -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}
if ($PhysicalRecoveryOnly) {
    Write-Host 'Three Windows physical recovery scenarios passed with external network access blocked.'
} else {
    Write-Host 'Windows package, native, and physical recovery checks passed with external network access blocked.'
}
