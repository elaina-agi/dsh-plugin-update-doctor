param([string]$RuntimeDir = $env:DSH_NODE_RUNTIME)
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($RuntimeDir)) { throw 'Pass -RuntimeDir <dsh runtime dependencies> or set DSH_NODE_RUNTIME; it must contain node\bin\node.exe and pnpm\bin\pnpm.mjs' }
if (-not (Test-Path -LiteralPath $RuntimeDir -PathType Container)) { throw 'The -RuntimeDir directory does not exist' }
$runtime = $RuntimeDir
$taskRoot = Split-Path $PSScriptRoot -Parent
$runner = Join-Path $PSScriptRoot 'real-plugin-install-update-runner.mjs'
if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) { throw 'Expected owned runner is absent' }
if (-not $env:DSH_NODE_EXECUTABLE -or $env:DSH_INSTALL_DIR -notlike '*app.asar*') { throw 'Installed Electron runtime is absent' }
$outputRoot = Join-Path $taskRoot 'artifacts\real-plugin-install-update'
$null = New-Item -ItemType Directory -Force -Path $outputRoot
$output = if ($env:DSH_TEST_OUTPUT) { Join-Path $outputRoot $env:DSH_TEST_OUTPUT } else { Join-Path $outputRoot 'evidence.json' }
if (Test-Path -LiteralPath $output) { throw 'Refuse to overwrite earlier evidence' }
& (Join-Path $runtime 'node\bin\node.exe') --check $runner
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$start = [System.Diagnostics.ProcessStartInfo]::new($env:DSH_NODE_EXECUTABLE)
foreach ($argument in @('--expose-internals', $runner, $output, (Join-Path $runtime 'pnpm\bin\pnpm.mjs'))) { $start.ArgumentList.Add($argument) }
$start.Environment['ELECTRON_RUN_AS_NODE'] = '1'
$start.UseShellExecute = $false
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
$start.StandardOutputEncoding = [System.Text.Encoding]::UTF8
$start.StandardErrorEncoding = [System.Text.Encoding]::UTF8
$start.WorkingDirectory = $taskRoot
$process = [System.Diagnostics.Process]::Start($start)
try {
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    Write-Output "INSTALL_UPDATE_PID=$($process.Id)"
    if (-not $process.WaitForExit(1500000)) {
        $process.Kill($true); $process.WaitForExit()
        [Console]::Out.Write($stdout.Result); [Console]::Error.Write($stderr.Result)
        throw 'Real-plugin upgrade run exceeded its owned deadline; outcome unknown.'
    }
    [Console]::Out.Write($stdout.Result)
    [Console]::Error.Write($stderr.Result)
    exit $process.ExitCode
} finally { $process.Dispose() }
