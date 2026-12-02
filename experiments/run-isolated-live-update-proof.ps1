param([Parameter(Mandatory)][string]$BaselineArchive, [Parameter(Mandatory)][string]$StageDirectory, [Parameter(Mandatory)][string]$IdentityFile, [ValidateSet('update','rollback','restart','restart-rollback')][string]$Scenario='update', [ValidateSet('latest','0.22.1')][string]$TargetVersion='latest')

$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot -Parent
$runner = Join-Path $PSScriptRoot 'isolated-live-update-proof.mjs'
$deps = Join-Path $env:DSH_HOME 'dsh-runtimes\dsh-primary-runtime\dependencies'
$node = Join-Path $deps 'node\bin\node.exe'
$pnpm = Join-Path $deps 'pnpm\bin\pnpm.mjs'
$source = (Get-Item -LiteralPath $BaselineArchive).FullName
$stage = (Get-Item -LiteralPath $StageDirectory).FullName
$identity = (Get-Item -LiteralPath $IdentityFile).FullName
if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ne '1fa6124447efdd74de065e90b6761b39c5933ac3895e39ec74b10f24521a648a') { throw 'Unexpected baseline fixture digest' }
if ((Split-Path $stage -Parent) -notlike '*union-staged*') { throw 'Expected the recorded union-staged generation directory' }
& $node --check $runner
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$id = [guid]::NewGuid().ToString('N')
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$root = Join-Path $temp ('dsh-isolated-live-proof-' + $id)
$dest = Join-Path $workspace ('artifacts\isolated-live-' + $id.Substring(0,8))
$null = New-Item -Path $dest -ItemType Directory
$null = New-Item -Path $root -ItemType Directory
Write-Output ('EVIDENCE=' + $dest)
$exitCode = 0
try {
    [IO.File]::Copy($source, (Join-Path $root 'baseline.tgz'), $false)
    foreach ($phase in @('seed',$Scenario,'verify')) {
        $start = [Diagnostics.ProcessStartInfo]::new($env:DSH_NODE_EXECUTABLE)
        foreach ($arg in @('--expose-internals', $runner, $root, $phase, (Join-Path $dest ($phase + '.json')), (Join-Path $root 'baseline.tgz'), $stage, $identity, $TargetVersion)) { $start.ArgumentList.Add($arg) }
        $start.Environment['ELECTRON_RUN_AS_NODE'] = '1'
        $start.Environment['DSH_PNPM'] = $pnpm
        $start.Environment.Remove('NODE_OPTIONS') | Out-Null
        $start.UseShellExecute = $false
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        $start.StandardOutputEncoding = [Text.Encoding]::UTF8
        $start.StandardErrorEncoding = [Text.Encoding]::UTF8
        $start.WorkingDirectory = $workspace
        $process = [Diagnostics.Process]::Start($start)
        Write-Output ('OWNED ' + $phase + ' PID=' + $process.Id)
        try {
            $stdout = $process.StandardOutput.ReadToEndAsync()
            $stderr = $process.StandardError.ReadToEndAsync()
            if (-not $process.WaitForExit(420000)) { $process.Kill($true); $process.WaitForExit(); throw 'Owned proof process timed out; its phase is unknown' }
            [Console]::Out.Write($stdout.Result)
            if ($stderr.Result) { [Console]::Error.Write($stderr.Result) }
            if ($process.ExitCode) { $exitCode = $process.ExitCode; break }
        } finally { $process.Dispose() }
    }
} finally {
    $item = Get-Item -LiteralPath $root
    $actual = $item.FullName
    if ($actual -ne $root -or (Split-Path $actual -Parent) -ne $temp -or (Split-Path $actual -Leaf) -notmatch '^dsh-isolated-live-proof-[a-f0-9]{32}$' -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Refuse to clean an unverified directory'
    }
    Remove-Item -LiteralPath $actual -Recurse -Force
    Write-Output 'OWNED_FIXTURE_CLEANED=true'
}
exit $exitCode
