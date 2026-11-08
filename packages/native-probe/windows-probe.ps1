param(
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9-]{36}$')][string]$RunToken,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$SourceSha256,
    [Parameter(Mandatory)][ValidatePattern('^[1-9][0-9]{0,19}$')][string]$InstanceId,
    [switch]$PhysicalRecoveryOnly
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-Location (Join-Path $PSScriptRoot '../..')
if ((Get-Location).Path -ne 'C:\work') { throw 'This fixture requires its isolated VM workspace.' }
if (Test-Path C:/tools) { throw 'The tool destination must be fresh.' }
New-Item C:/tools -ItemType Directory | Out-Null
$pins = Get-Content (Join-Path $PSScriptRoot 'windows-toolchains.json') -Raw | ConvertFrom-Json

function Get-PinnedTool([string]$Name, [string]$Filename, [switch]$MicrosoftSigned) {
    $pin = $pins.$Name
    $destination = Join-Path C:/tools $Filename
    Invoke-WebRequest $pin.url -UseBasicParsing -OutFile $destination -TimeoutSec 300
    if ((Get-FileHash $destination -Algorithm SHA256).Hash.ToLowerInvariant() -ne $pin.sha256) {
        throw "Tool checksum mismatch: $Name"
    }
    if ($MicrosoftSigned) {
        $signature = Get-AuthenticodeSignature $destination
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
            throw "Microsoft signature validation failed: $Name"
        }
    }
    return $destination
}

$installer = Get-PinnedTool 'buildtools' 'buildtools.exe' -MicrosoftSigned
$channel = Get-PinnedTool 'vs-channel' 'vs.chman'
$installed = Start-Process $installer -ArgumentList @('--quiet', '--wait', '--norestart',
    '--channelUri', $channel, '--add', 'Microsoft.VisualStudio.Workload.VCTools', '--includeRecommended') -Wait -PassThru
if ($installed.ExitCode -notin @(0, 3010)) { throw "MSVC installation failed: $($installed.ExitCode)" }
Write-Host "MSVC installer result: $($installed.ExitCode)"

if (-not $PhysicalRecoveryOnly) {
    $webview = Get-PinnedTool 'webview' 'webview.exe' -MicrosoftSigned
    $installed = Start-Process $webview -ArgumentList @('/silent', '/install') -Wait -PassThru
    if ($installed.ExitCode -ne 0) { throw "WebView2 installation failed: $($installed.ExitCode)" }

    & "$PSScriptRoot/windows-environment.ps1"
    $rustup = Get-PinnedTool 'rustup' 'rustup-init.exe'
    & $rustup -y --default-toolchain 1.91.1 --profile minimal --no-modify-path
    if ($LASTEXITCODE -ne 0) { throw 'Rust installation failed.' }
    $env:PATH = 'C:\cargo\bin;' + $env:PATH
    & rustup component add rustfmt clippy --toolchain 1.91.1
    if ($LASTEXITCODE -ne 0) { throw 'Rust analysis components unavailable.' }
}

foreach ($name in @('node', 'bun', 'python')) {
    $zip = Get-PinnedTool $name "$name.zip"
    Expand-Archive $zip -DestinationPath "C:/tools/$name"
}
if ($PhysicalRecoveryOnly) {
    & "$PSScriptRoot/windows-build-and-test.ps1" -PhysicalRecoveryOnly
    exit 0
}
try {
    & "$PSScriptRoot/verify-windows-native.ps1"
    throw 'Noninteractive desktop verification was unexpectedly accepted.'
} catch {
    if ($_.Exception.Message -ne 'Packaged desktop verification requires an interactive Windows session.') { throw }
    Write-Host 'Noninteractive desktop rejection control passed.'
}
& "$PSScriptRoot/windows-interactive-setup.ps1" -RunToken $RunToken -SourceSha256 $SourceSha256 -InstanceId $InstanceId
