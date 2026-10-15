param(
    [Parameter(Mandatory)][string]$Package,
    [Parameter(Mandatory)][string]$Destination
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (-not (Test-Path $Package -PathType Leaf) -or -not (Test-Path $Destination -PathType Container)) {
    throw 'Package and disposable extraction directory must exist.'
}
$log = Join-Path $Destination 'msi-extract.log'
# MSI properties require quoting the value, not the entire NAME=value argument.
$child = Start-Process msiexec.exe -PassThru -ArgumentList @('/a', "`"$Package`"", '/qn',
    "TARGETDIR=`"$Destination`"", '/l*v', "`"$log`"")
if (-not $child.WaitForExit(60000)) {
    $child.Kill()
    $child.WaitForExit()
    throw 'MSI extraction timed out; diagnostic directory retained.'
}
if ($child.ExitCode -ne 0) { throw "MSI extraction failed: $($child.ExitCode)" }
