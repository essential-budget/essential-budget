param(
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9-]{36}$')][string]$RunToken,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$SourceSha256,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+$')][string]$InstanceId
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-Location (Join-Path $PSScriptRoot '../..')
if ((Get-Location).Path -ne 'C:\work' -or $env:USERNAME -ne 'probe') {
    throw 'Interactive setup requires the disposable VM workspace and account.'
}
# Positively identify the disposable VM before changing its test account.
$headers = @{'Metadata-Flavor' = 'Google'}
$metadata = 'http://metadata.google.internal/computeMetadata/v1/instance/'
$observedId = [string](Invoke-RestMethod ($metadata + 'id') -Headers $headers -TimeoutSec 10)
$observedName = Invoke-RestMethod ($metadata + 'name') -Headers $headers -TimeoutSec 10
if ($observedId -ne $InstanceId -or $observedName -ne ('eb-native-' + $RunToken)) {
    throw 'Disposable VM identity mismatch; account setup refused.'
}
New-Item C:/work/.local -ItemType Directory -Force | Out-Null
$identity = @{schemaVersion=1; runToken=$RunToken; sourceSha256=$SourceSha256; instanceId=$InstanceId}
$identity | ConvertTo-Json | Set-Content C:/work/.local/windows-interactive-identity.json
@{status='pending'; identity=$identity} | ConvertTo-Json -Depth 4 | Set-Content C:/work/.local/windows-interactive-result.json

$pins = Get-Content "$PSScriptRoot/windows-toolchains.json" -Raw | ConvertFrom-Json
$archive = 'C:/tools/autologon.zip'
Invoke-WebRequest $pins.autologon.url -UseBasicParsing -OutFile $archive -TimeoutSec 120
if ((Get-FileHash $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $pins.autologon.sha256) {
    throw 'Interactive-session utility archive checksum mismatch.'
}
Expand-Archive $archive -DestinationPath C:/tools/autologon
$tool = 'C:/tools/autologon/Autologon64.exe'
$signature = Get-AuthenticodeSignature $tool
if ((Get-FileHash $tool -Algorithm SHA256).Hash.ToLowerInvariant() -ne $pins.autologon.executableSha256 -or
    $signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
    throw 'Interactive-session utility identity verification failed.'
}
# A fresh synthetic password stays on this disposable machine in the LSA store.
# Never write it to a receipt, transcript, source file, or command output.
$bytes = New-Object byte[] 48
$random = [Security.Cryptography.RandomNumberGenerator]::Create()
try {
    $random.GetBytes($bytes)
    $password = 'Aa1!' + [Convert]::ToBase64String($bytes)
    Set-LocalUser -Name probe -Password (ConvertTo-SecureString $password -AsPlainText -Force)
    & $tool /accepteula probe $env:COMPUTERNAME $password *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Secure interactive-session configuration failed.' }
} finally {
    $password = $null
    [Array]::Clear($bytes, 0, $bytes.Length)
    $random.Dispose()
}
Set-ItemProperty 'HKLM:/SOFTWARE/Microsoft/Windows NT/CurrentVersion/Winlogon' AutoLogonCount 1 -Type DWord
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:/work/packages/native-probe/windows-interactive-controller.ps1'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User probe
$principal = New-ScheduledTaskPrincipal -UserId probe -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 65)
Register-ScheduledTask -TaskName 'EssentialBudgetNativeInteractiveProof' -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
Write-Host 'Disposable interactive desktop configured; reboot scheduled.'
shutdown.exe /r /t 15 /d p:0:0
if ($LASTEXITCODE -ne 0) { throw 'Disposable desktop reboot scheduling failed.' }
