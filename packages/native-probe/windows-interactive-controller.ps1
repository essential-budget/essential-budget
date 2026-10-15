$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '../..')
if ((Get-Location).Path -ne 'C:\work' -or $env:USERNAME -ne 'probe') {
    throw 'Interactive verification requires its disposable workspace and account.'
}
$identity = Get-Content C:/work/.local/windows-interactive-identity.json -Raw | ConvertFrom-Json
$session = [Diagnostics.Process]::GetCurrentProcess().SessionId
$receipt = @{identity=$identity; session=$session; interactive=[Environment]::UserInteractive; status='running'}
$result = 'C:/work/.local/windows-interactive-result.json'
$receipt | ConvertTo-Json -Depth 4 | Set-Content $result
$child = $null
try {
    Set-ItemProperty 'HKLM:/SOFTWARE/Microsoft/Windows NT/CurrentVersion/Winlogon' AutoAdminLogon '0'
    if ($session -eq 0 -or -not $receipt.interactive) { throw 'An interactive desktop session is required.' }
    # Exercise the same process boundary with known success and failure before
    # trusting it to report a native build's result.
    foreach ($expectedExit in @(0, 7)) {
        $control = Start-Process powershell.exe -ArgumentList "-NoProfile -Command exit $expectedExit" -NoNewWindow -PassThru -RedirectStandardOutput C:/work/.local/windows-exit-control.stdout -RedirectStandardError C:/work/.local/windows-exit-control.stderr
        try {
            $handle = $control.Handle
            if (-not $control.WaitForExit(30000)) {
                & taskkill.exe /PID $control.Id /T /F *> $null
                throw 'Child exit-code control timed out.'
            }
            $control.WaitForExit()
            if ($null -eq $control.ExitCode -or $control.ExitCode -ne $expectedExit) {
                throw 'Child exit-code control returned an incorrect result.'
            }
        } finally { $control.Dispose() }
    }
    # Native stderr contains compiler status as well as errors. Keep the two
    # byte streams separate and decide success from the actual process exit.
    $child = Start-Process powershell.exe -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File C:/work/packages/native-probe/windows-build-and-test.ps1' -NoNewWindow -PassThru -RedirectStandardOutput C:/work/.local/windows-interactive.stdout -RedirectStandardError C:/work/.local/windows-interactive.stderr
    $handle = $child.Handle
    if (-not $child.WaitForExit(3600000)) {
        # Only the process tree created above belongs to this controller.
        & taskkill.exe /PID $child.Id /T /F *> $null
        throw 'Interactive verification exceeded its bounded deadline.'
    }
    $child.WaitForExit()
    $receipt.exitCode = $child.ExitCode
    if ($null -eq $receipt.exitCode -or $receipt.exitCode -ne 0) { throw 'Interactive build or native verification failed.' }
    $receipt.status = 'passed'
} catch {
    $receipt.status = 'failed'
    $receipt.error = $_.Exception.Message
} finally {
    if ($null -ne $child) { $child.Dispose() }
    $receipt | ConvertTo-Json -Depth 4 | Set-Content $result
}
if ($receipt.status -ne 'passed') { exit 1 }
