#Requires -Version 7.4
param(
    [Parameter(Mandatory=$true)][string]$Portable,
    [Parameter(Mandatory=$true)][string]$Candidate,
    [Parameter(Mandatory=$true)][string]$Scratch,
    [string]$Baseline = (Join-Path $PSScriptRoot '../../../../tmp/bvc-lab/Xynapse-portable-win32-x64-1.108.0.zip')
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'The packaged host is for Windows x64.' }
$Portable = (Resolve-Path -LiteralPath $Portable).Path
$Candidate = (Resolve-Path -LiteralPath $Candidate).Path
$Baseline = (Resolve-Path -LiteralPath $Baseline).Path
& python -B (Join-Path $PSScriptRoot 'build_portable.py') --verify-only $Baseline $Candidate $Portable
if ($LASTEXITCODE -ne 0) { throw 'Portable verification failed before launch.' }

# The only executable used below comes from the just-verified portable archive.
New-Item -ItemType Directory -Force -Path $Scratch | Out-Null
$stage = Join-Path (Resolve-Path -LiteralPath $Scratch).Path ('p-' + [guid]::NewGuid().ToString('N').Substring(0,12))
New-Item -ItemType Directory -Path $stage | Out-Null
Write-Output $stage
$app = Join-Path $stage 'app'
[IO.Compression.ZipFile]::ExtractToDirectory($Portable, $app)
$code = Join-Path $app 'Xynapse.exe'

# On Windows the data/ marker takes precedence over --user-data-dir. Seed only
# this fresh profile. test_host.ps1 also isolates HOME, AppData and model access.
$user = Join-Path $app 'data/user-data/User'
New-Item -ItemType Directory -Path $user | Out-Null
@{
    'telemetry.telemetryLevel' = 'off'
    'update.mode' = 'none'
    'extensions.autoUpdate' = $false
    'extensions.autoCheckUpdates' = $false
    'extensions.ignoreRecommendations' = $true
    'git.enabled' = $false
    'workbench.startupEditor' = 'none'
    'xynapse.enableNextEdit' = $false
    'xynapse.showInlineTip' = $false
    'xynapse.pauseCodebaseIndexOnStart' = $true
} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $user 'settings.json') -Encoding utf8

# Give --extensionDevelopmentPath a tiny, unrelated probe. Copy the launcher
# unchanged so its sibling test entry can call this probe, which in turn runs
# the shared host fixture against the extension discovered by the real shell.
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'test_host.ps1') -Destination $stage
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'host.cjs') -Destination (Join-Path $stage 'fixture.cjs')
@'
const assert = require("node:assert/strict");
const vscode = require("vscode");
exports.run = async () => {
  const probe = vscode.extensions.getExtension("bvc.portable-probe");
  assert.ok(probe, "Test extension was not loaded");
  await (await probe.activate()).run();
};
'@ | Set-Content -LiteralPath (Join-Path $stage 'host.cjs') -Encoding utf8

$probe = Join-Path $stage 'probe/extension'
New-Item -ItemType Directory -Path $probe | Out-Null
@{
    name = 'portable-probe'
    publisher = 'bvc'
    version = '0.0.1'
    engines = @{ vscode = '^1.108.0' }
    main = './index.js'
    activationEvents = @()
} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $probe 'package.json') -Encoding utf8
@'
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");
const root = process.env.BVC_TEST_ROOT;
const stage = path.dirname(root);
const app = path.join(stage, "app");
const expected = path.join(app, "resources", "app", "extensions", "xynapse-assistant");
const normalize = p => path.resolve(p).toLowerCase();
exports.activate = context => ({
  async run() {
    const target = vscode.extensions.getExtension("xynapse.xynapse-assistant");
    const report = {
      appRoot: vscode.env.appRoot, version: vscode.version, profile: context.globalStorageUri.fsPath,
      probe: context.extensionPath, assistant: target?.extensionPath, versionAssistant: target?.packageJSON.version,
    };
    const write = () => fs.writeFileSync(path.join(stage, "portable.json"), JSON.stringify(report, null, 2));
    write();
    assert.equal(context.extensionMode, vscode.ExtensionMode.Test);
    assert.equal(normalize(context.extensionPath), normalize(path.join(root, "vsix", "extension")));
    assert.equal(normalize(report.appRoot), normalize(path.join(app, "resources", "app")));
    assert.equal(report.version, "1.108.0");
    assert.equal(normalize(report.profile), normalize(path.join(app, "data", "user-data", "User", "globalStorage", "bvc.portable-probe")));
    assert.ok(target, "Assistant was not found");
    assert.equal(normalize(target.extensionPath), normalize(expected));
    assert.equal(report.versionAssistant, JSON.parse(fs.readFileSync(path.join(expected, "package.json"), "utf8")).version);
    await require(path.join(stage, "fixture.cjs")).checkAssistant(expected);
    report.active = target.isActive;
    write();
    assert.ok(report.active, "The built-in Assistant did not activate");
  },
});
'@ | Set-Content -LiteralPath (Join-Path $probe 'index.js') -Encoding utf8
$probeZip = Join-Path $stage 'probe.zip'
[IO.Compression.ZipFile]::CreateFromDirectory((Join-Path $stage 'probe'), $probeZip)
& (Join-Path $stage 'test_host.ps1') -Code $code -Candidate $probeZip -Scratch $stage
$report = Get-Content -LiteralPath (Join-Path $stage 'portable.json') -Raw | ConvertFrom-Json
if ($report.active -ne $true) { throw 'Built-in Assistant activation was not established.' }

# The first scan of this clean profile must classify that exact copy as a valid
# system extension. An empty user cache rules out an installed replacement.
$cache = Join-Path $app 'data/user-data/CachedProfilesData/__default__profile__'
$builtins = Get-Content -LiteralPath (Join-Path $cache 'extensions.builtin.cache') -Raw | ConvertFrom-Json -AsHashtable
$users = Get-Content -LiteralPath (Join-Path $cache 'extensions.user.cache') -Raw | ConvertFrom-Json -AsHashtable
$matchesById = @($builtins.result | Where-Object { $_.identifier.id -eq 'xynapse.xynapse-assistant' })
if ($users.result.Count -ne 0 -or $matchesById.Count -ne 1) { throw 'Unexpected extension cache contents.' }
$entry = $matchesById[0]
if (-not $entry.isBuiltin -or -not $entry.isValid -or $entry.manifest.version -ne $report.versionAssistant -or
    $entry.location.scheme -ne 'file' -or [IO.Path]::GetFullPath($entry.location.path.TrimStart('/')) -ne $report.assistant) {
    throw 'Cached Assistant does not match the activated built-in extension.'
}
$report | Add-Member -NotePropertyName validBuiltin -NotePropertyValue $true
$report | Add-Member -NotePropertyName userExtensions -NotePropertyValue $users.result.Count
$report | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stage 'portable.json') -Encoding utf8
$report | ConvertTo-Json
