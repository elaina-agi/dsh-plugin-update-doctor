param([Parameter(Mandatory)][string]$Output)

$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot -Parent
$runner = Join-Path $PSScriptRoot 'second-shape-proof.mjs'
$deps = Join-Path $env:DSH_HOME 'dsh-runtimes\dsh-primary-runtime\dependencies'
$node = (Get-Item -LiteralPath (Join-Path $deps 'node\bin\node.exe')).FullName
$pnpm = (Get-Item -LiteralPath (Join-Path $deps 'pnpm\bin\pnpm.mjs')).FullName
$electron = (Get-Item -LiteralPath $env:DSH_NODE_EXECUTABLE).FullName
$dest = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if (Test-Path -LiteralPath $dest) { throw 'Use a new output file' }
& $node --check $runner
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$leaf = 'dsh-second-shape-proof-' + [guid]::NewGuid().ToString('N')
$temp = (Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName.TrimEnd('\')
$root = Join-Path $temp $leaf
$null = New-Item -Path $root -ItemType Directory
try {
    [IO.File]::WriteAllText((Join-Path $root '.owned'), $leaf)
    $start = [Diagnostics.ProcessStartInfo]::new($electron)
    foreach ($arg in @('--expose-internals', $runner, $root, $pnpm, $node, $dest)) { $start.ArgumentList.Add($arg) }
    $start.Environment['ELECTRON_RUN_AS_NODE'] = '1'
    $start.Environment.Remove('NODE_OPTIONS') | Out-Null
    $start.UseShellExecute = $false
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = [Text.Encoding]::UTF8
    $start.StandardErrorEncoding = [Text.Encoding]::UTF8
    $start.WorkingDirectory = $workspace
    Write-Output ('EVIDENCE=' + $dest)
    Write-Output ('OWNED_ROOT=' + $root)
    $process = [Diagnostics.Process]::Start($start)
    Write-Output ('OWNED_HOST_PID=' + $process.Id)
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit(360000)) { $process.Kill($true); $process.WaitForExit(); throw 'Owned proof Host timed out' }
        [Console]::Out.Write($stdout.Result)
        if ($stderr.Result) { [Console]::Error.Write($stderr.Result) }
        $exitCode = $process.ExitCode
    } finally { $process.Dispose() }
} finally {
    $item = Get-Item -LiteralPath $root
    $actual = $item.FullName
    if ($actual -ne $root -or (Split-Path $actual -Parent) -ne $temp -or (Split-Path $actual -Leaf) -notmatch '^dsh-second-shape-proof-[a-f0-9]{32}$' -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Refuse to clean an unverified directory'
    }
    if ([IO.File]::ReadAllText((Join-Path $actual '.owned')) -ne $leaf) { throw 'Missing exact ownership marker' }
    Remove-Item -LiteralPath $actual -Recurse -Force
    if (Test-Path -LiteralPath $actual) { throw 'Owned fixture cleanup failed' }
    Write-Output 'OWNED_FIXTURE_CLEANED=true'
}
exit $exitCode
