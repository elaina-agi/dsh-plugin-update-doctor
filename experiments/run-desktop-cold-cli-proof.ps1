param([Parameter(Mandatory)][string]$BaselineArchive)

$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot -Parent
$runner = Join-Path $PSScriptRoot 'desktop-cold-cli-observe.mjs'
$exe = $env:DSH_NODE_EXECUTABLE
$anchor = $env:DSH_INSTALL_DIR
if (-not $exe -or $anchor -notlike '*app.asar*') { throw 'Installed Desktop carrier required' }
$cli = Join-Path (Split-Path $exe -Parent) 'resources\runtime\cli\bin\dsh.cmd'
$backupHash = '1FA6124447EFDD74DE065E90B6761B39C5933AC3895E39EC74B10F24521A648A'
$source = (Get-Item -LiteralPath $BaselineArchive).FullName
if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ne $backupHash) { throw 'Unexpected original fixture digest' }
$origin = 'https://registry.npmjs.org'
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$token = [guid]::NewGuid().ToString('N')
$ownedName = 'dsh-desktop-cli-proof-' + $token
$fixture = Join-Path $temp $ownedName
$dest = Join-Path $workspace ('artifacts\desktop-cold-cli-' + $token.Substring(0,8))
$profile = Join-Path $fixture 'profiles\desktop'
$marker = Join-Path $fixture 'owner'
$knownRealHome = [IO.Path]::GetFullPath($env:DSH_HOME).TrimEnd('\')
if ($fixture.StartsWith($knownRealHome + '\', [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $fixture)) { throw 'Expected an unused independent test fixture' }
$null = New-Item -Path $fixture -ItemType Directory
$null = New-Item -Path $dest -ItemType Directory
$utf8 = [Text.UTF8Encoding]::new($false)
$runDiagnostics = [Collections.Generic.List[object]]::new()
$fixturePatch = Join-Path $profile 'cordis.patch.yml'
function PatchHash { (Get-FileHash -LiteralPath $fixturePatch -Algorithm SHA256).Hash }
function WriteNew([string]$path,[string]$body) {
    $f = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    try { $bytes = $utf8.GetBytes($body); $f.Write($bytes, 0, $bytes.Length) } finally { $f.Dispose() }
}
WriteNew $marker $ownedName

function AssertFixture {
    $item = Get-Item -LiteralPath $fixture
    if ($item.FullName -ne $fixture -or (Split-Path $item.FullName -Parent) -ne $temp -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or [IO.File]::ReadAllText($marker) -ne $ownedName) { throw 'Fixture ownership check failed' }
}

function Observe([string]$label, [string]$name='-', [string]$version='-', [string]$kind='-', [string]$row='-') {
    AssertFixture
    $launch = [Diagnostics.ProcessStartInfo]::new($exe)
    $launch.WorkingDirectory = $fixture
    $launch.UseShellExecute = $false
    $launch.RedirectStandardOutput = $true
    $launch.RedirectStandardError = $true
    $launch.StandardOutputEncoding = $utf8
    $launch.StandardErrorEncoding = $utf8
    $launch.Environment['ELECTRON_RUN_AS_NODE'] = '1'
    $launch.Environment['DSH_INSTALL_DIR'] = $anchor
    foreach ($arg in @('--expose-internals',$runner,$fixture,$label,(Join-Path $dest ($label + '.json')),$name,$version,$kind,$row)) { $launch.ArgumentList.Add($arg) }
    $beforePatch = PatchHash
    $p = [Diagnostics.Process]::Start($launch)
    try {
        $o = $p.StandardOutput.ReadToEndAsync()
        $e = $p.StandardError.ReadToEndAsync()
        if (-not $p.WaitForExit(120000)) { $p.Kill($true); $p.WaitForExit(); throw 'Owned observation process timed out' }
        if ($e.Result) { [Console]::Error.Write($e.Result) }
        [Console]::Write($o.Result)
        if ($p.ExitCode) { throw ('Observation failed: ' + $label) }
        $runDiagnostics.Add(@{ phase=$label; operation='fresh-host'; patchChanged=((PatchHash) -ne $beforePatch) })
    } finally { $p.Dispose() }
}

function InstallExact([string]$spec) {
    AssertFixture
    if ($env:DSH_HOME -cne $fixture -or (Get-Location).Path -cne $fixture) { throw 'CLI environment not bound to the owned directory' }
    $beforePatch = PatchHash
    & $cli plugin --profile desktop add $spec --save-exact ("--registry=$origin") --ignore-scripts
    if ($LASTEXITCODE) { throw ('Official Desktop CLI exited ' + $LASTEXITCODE) }
    $changed = (PatchHash) -ne $beforePatch
    $runDiagnostics.Add(@{ phase=if ($spec -eq $backup) { 'local-archive' } else { $spec }; operation='official-cli'; patchChanged=$changed })
    if ($changed) { throw 'Official CLI changed the fixture patch while no Host was running' }
}

Write-Output ('EVIDENCE=' + $dest)
Push-Location $fixture
try {
    AssertFixture
    $null = New-Item -Path $profile -ItemType Directory
    $backup = Join-Path $fixture 'rollback fixture.tgz'
    [IO.File]::Copy($source, $backup, $false)
    $emptyNpm = Join-Path $fixture 'empty-npm-config'
    WriteNew $emptyNpm '# owned fixture; no credentials'
    Get-ChildItem Env: | Where-Object Name -Match '^DSH_|(?:API_KEY|AUTH_TOKEN|ACCESS_TOKEN|SECRET|PASSWORD)|^npm_config_|^PNPM_|^NODE_OPTIONS$|^ELECTRON_RUN_AS_NODE$' | ForEach-Object { Remove-Item -LiteralPath ('Env:' + $_.Name) }
    $env:DSH_HOME = $fixture
    $env:DSH_TELEMETRY_DISABLED = '1'
    $env:HOME = $fixture
    $env:USERPROFILE = $fixture
    $env:APPDATA = Join-Path $fixture 'AppData\Roaming'
    $env:LOCALAPPDATA = Join-Path $fixture 'AppData\Local'
    $env:DSH_AGENTS_HOME = Join-Path $fixture 'agents-home'
    $env:NPM_CONFIG_USERCONFIG = $emptyNpm
    $env:NPM_CONFIG_GLOBALCONFIG = $emptyNpm
    $env:CI = 'true'
    $manifest = [ordered]@{name='owned-desktop-cli-proof';version='1.0.0';private=$true;type='module';dependencies=@{};dsh=@{profile=@{bundles=@('@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app')}}}
    WriteNew (Join-Path $profile 'package.json') ($manifest | ConvertTo-Json -Depth 10)
    WriteNew (Join-Path $profile 'cordis.yml') '[]'
    $disabled = @('web-runtime','harness-dev-context','open-in-app','directory-picker','client-hmr','session-title-llm','llm-deepseek','llm-deepseek-account','llm-pi-ai','session-telemetry-otel','desktop-product-telemetry','product-analytics')
    $patch = @($disabled | ForEach-Object { @{id=$_;disabled=$true} }) + @(
        @{id='credentials';config=@{path=(Join-Path $fixture 'owned-empty.yaml');dshHome=$fixture;watch=$false}},
        @{id='agent-loop';config=@{agents=@()}},
        @{id='webserver';config=@{host='127.0.0.1';port=0;compression='none'}},
        @{id='web';config=@{searchProvider='deepseek-official';fetchProvider='http'}},
        @{id='web-search-free';name='dsh-union-search';config=@{provider='bing';blockSystemSearch=$true;legacyYamlMigrated=$true;advanceFetchAllowPrivate=$true;disabledEngines=@()}}
    )
    WriteNew (Join-Path $profile 'cordis.patch.yml') ($patch | ConvertTo-Json -Depth 12)
    $store = (Join-Path $fixture 'pnpm-store') | ConvertTo-Json -Compress
    $cache = (Join-Path $fixture 'pnpm-cache') | ConvertTo-Json -Compress
    WriteNew (Join-Path $profile 'pnpm-workspace.yaml') ("autoInstallPeers: false`nstrictPeerDependencies: false`nnodeLinker: hoisted`nregistry: $origin`nstoreDir: $store`ncacheDir: $cache`npackageImportMethod: copy`nminimumReleaseAge: 0`n")
    $patchHash = (Get-FileHash -LiteralPath (Join-Path $profile 'cordis.patch.yml') -Algorithm SHA256).Hash
    Observe binding
    $label = & $cli --version
    if ($LASTEXITCODE -or $label -cne '0.2.2-rc.5') { throw 'Unexpected launcher or version' }
    $listed = & $cli plugin --profile desktop list --depth=0 --json | Out-String
    if ($LASTEXITCODE -or $listed -notmatch 'owned-desktop-cli-proof') { throw 'Desktop CLI did not read the unique fixture marker via list' }
    WriteNew (Join-Path $dest 'cli-binding.json') (@{version=$label;mode='dsh.cmd plugin --profile desktop list --depth=0 --json';readFixtureMarker=$true} | ConvertTo-Json)
    InstallExact $backup
    Observe 'union-before' 'dsh-union-search' '0.11.1' 'archive' 'web-search-free'
    InstallExact 'dsh-union-search@0.22.1'
    Observe 'union-upgraded' 'dsh-union-search' '0.22.1' 'npm' 'web-search-free'
    InstallExact $backup
    Observe 'union-restored' 'dsh-union-search' '0.11.1' 'archive' 'web-search-free'
    InstallExact 'dsh-trust-check@0.2.5'
    Observe 'trust-before' 'dsh-trust-check' '0.2.5' 'npm' 'dsh-trust-check'
    InstallExact 'dsh-trust-check@0.2.6'
    Observe 'trust-upgraded' 'dsh-trust-check' '0.2.6' 'npm' 'dsh-trust-check'
    InstallExact 'dsh-trust-check@0.2.5'
    Observe 'trust-restored' 'dsh-trust-check' '0.2.5' 'npm' 'dsh-trust-check'
    if ((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash -ne $backupHash) { throw 'CLI changed the rollback archive' }
    $hostMutation = @($runDiagnostics | Where-Object { $_.operation -eq 'fresh-host' -and $_.patchChanged } | ForEach-Object { $_.phase })
    WriteNew (Join-Path $dest 'result.json') (@{passed=$true;cliPatchUnchanged=$true;initialPatchRestored=((PatchHash) -eq $patchHash);freshHostPatchChanges=$hostMutation;profile='isolated desktop';officialLauncher=$true;ignoreScripts=$true;preservedSelection=$true;observations=$runDiagnostics} | ConvertTo-Json -Depth 6)
} finally {
    Pop-Location
    AssertFixture
    Remove-Item -LiteralPath $fixture -Recurse -Force
    Write-Output 'OWNED_CLI_FIXTURE_CLEANED=true'
}
