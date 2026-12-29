$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$sourceFile = Join-Path $scriptDir "Program.cs"
$outDir = Join-Path $scriptDir "bin"
$outExe = Join-Path $outDir "ePointPrintHelper.exe"

New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) {
    throw "csc.exe not found at $csc"
}

$fx = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319"
$wpf = Join-Path $fx "WPF"
$winmd = "C:\Windows\System32\WinMetadata"

$refs = @(
    "$fx\System.dll",
    "$fx\System.Core.dll",
    "$fx\System.Drawing.dll",
    "$fx\System.Management.dll",
    "$fx\System.Web.Extensions.dll",
    "$fx\System.Runtime.dll",
    "$fx\System.Runtime.WindowsRuntime.dll",
    "$fx\System.Runtime.InteropServices.WindowsRuntime.dll",
    "$wpf\System.Printing.dll",
    "$wpf\ReachFramework.dll",
    "$wpf\WindowsBase.dll",
    "$winmd\Windows.Foundation.winmd",
    "$winmd\Windows.Data.winmd",
    "$winmd\Windows.Storage.winmd",
    "$winmd\Windows.Graphics.winmd"
)

$argsList = @(
    "/nologo",
    "/target:exe",
    "/platform:x64",
    "/optimize+",
    "/out:$outExe"
)
foreach ($r in $refs) {
    $argsList += "/r:$r"
}
$argsList += $sourceFile

Write-Host "Compiling ePointPrintHelper.exe with .NET Framework 4.x csc.exe..."
& $csc @argsList
if ($LASTEXITCODE -ne 0) {
    throw "C# compilation failed with exit code $LASTEXITCODE"
}

Write-Host "Built: $outExe"
Get-Item $outExe | Select-Object FullName, Length, LastWriteTime
