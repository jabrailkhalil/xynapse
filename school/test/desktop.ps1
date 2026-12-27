#Requires -Version 7.4
# Run a built Windows x64 Light using an existing Playwright module.
# Use -Smoke for one project lesson, -NoFolder for an empty window or
# -NoFolder -TryExample to create a lesson from the welcome screen.
# Use -Restricted to confirm an untrusted folder cannot execute code.
# -Factory -NoFolder -TryExample checks the Run button on a clean first launch
# without preloading settings, skipping release notes or overriding updates.
# -SkipCpp is intended only for partial developer builds without C++.
# The extension and student programs run only in temporary test profiles.
param(
    [Parameter(Mandatory)][string]$Code,
    [Parameter(Mandatory)][string]$Playwright,
    [string]$Version,
    [switch]$NoFolder,
    [switch]$TryExample,
    [switch]$Factory,
    [switch]$Smoke,
    [switch]$SkipCpp,
    [switch]$Restricted,
    [switch]$UseSystemGraphics
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or -not [Environment]::Is64BitOperatingSystem) {
    throw 'This test requires Windows x64.'
}
if ($TryExample -and -not $NoFolder) { throw 'Use -TryExample with -NoFolder.' }
if ($Factory -and -not $NoFolder) { throw 'Use -Factory with -NoFolder.' }
if ($NoFolder -and $Restricted) { throw 'Use -Restricted with a folder.' }
$Code = (Resolve-Path -LiteralPath $Code).Path
$Playwright = (Resolve-Path -LiteralPath $Playwright).Path
$source = Split-Path -Parent $Code
if ((Split-Path -Leaf $Code) -ne 'XynapseLight.exe') { throw 'Use XynapseLight.exe.' }
$manifest = Get-Content -Raw -LiteralPath "$source\resources\app\package.json" | ConvertFrom-Json
if ($Version -and $manifest.version -ne $Version) { throw 'Unexpected desktop version.' }
if (Test-Path -LiteralPath "$source\resources\app\extensions\xynapse-assistant") { throw 'Assistant is present.' }
if (-not (Test-Path -LiteralPath "$source\resources\app\extensions\xynapse-school\package.json")) {
    throw 'School extension missing.'
}
if (-not (Test-Path -LiteralPath "$Playwright\package.json")) { throw 'Install Playwright locally before running.' }

$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$scratch = Join-Path $root 'tmp\qa'
if ($scratch -eq $source -or $scratch.StartsWith(($source + '\'), [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Test scratch must be outside the app.'
}
foreach ($dir in "$root\tmp",$scratch) {
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    if ((Get-Item -LiteralPath $dir).LinkType) { throw 'Use a local scratch directory without links.' }
}
$run = Join-Path $scratch ('ui-' + [guid]::NewGuid().ToString('N').Substring(0,12))
New-Item -ItemType Directory -Path $run | Out-Null
foreach ($dir in 'Практикум 7А & класс','home\Documents','extensions','temp','appdata','localappdata') {
    New-Item -ItemType Directory -Path (Join-Path $run $dir) -Force | Out-Null
}
Write-Output "School test root $run"
$profile = "$run\profile"
$portable = Test-Path -LiteralPath "$source\data" -PathType Container
if ($portable) {
    if (Get-ChildItem -LiteralPath "$source\data" -Force) { throw 'Test a fresh extraction with empty data/.' }
    if (Get-ChildItem -LiteralPath $source -Recurse -Attributes ReparsePoint | Select-Object -First 1) {
        throw 'Use a portable extraction without links.'
    }
    $copy = "$run\app"
    Copy-Item -LiteralPath $source -Destination $copy -Recurse -Force
    $Code = Join-Path $copy 'XynapseLight.exe'
    $profile = Join-Path $copy 'data\user-data'
}

if ($Factory) {
    if (Test-Path -LiteralPath $profile) { throw 'Factory run requires a clean profile.' }
} else {
    $settings = @{
        'telemetry.telemetryLevel'='off'
        'update.mode'='none'
        'extensions.autoUpdate'=$false
        'extensions.autoCheckUpdates'=$false
        'extensions.ignoreRecommendations'=$true
        'git.openRepositoryInParentFolders'='never'
        # DOM rendering lets the test inspect the output without using the clipboard.
        'terminal.integrated.gpuAcceleration'='off'
    }
    if ($Restricted) {
        $settings['security.workspace.trust.startupPrompt']='never'
        $settings['security.workspace.trust.banner']='always'
    }
    New-Item -ItemType Directory -Path "$profile\User" -Force | Out-Null
    $settings | ConvertTo-Json | Set-Content -LiteralPath "$profile\User\settings.json" -Encoding utf8
}

# Pass a small environment to the IDE. In particular, do not inherit PATH,
# Python, Node, provider credentials or the logged-in editor profile.
$launch = [Diagnostics.ProcessStartInfo]::new($Code)
$launch.UseShellExecute = $false
$launch.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
$launch.CreateNoWindow = $true
$launch.WorkingDirectory = $run
$launch.Environment.Clear()
foreach ($var in 'SystemRoot','SystemDrive','windir','ComSpec','PATHEXT','PROCESSOR_ARCHITECTURE',
    'ProgramFiles','ProgramFiles(x86)','ProgramW6432','ProgramData','ALLUSERSPROFILE','PUBLIC',
    'NUMBER_OF_PROCESSORS','OS','USERNAME','USERDOMAIN','COMPUTERNAME') {
    if ([Environment]::GetEnvironmentVariable($var)) { $launch.Environment[$var]=[Environment]::GetEnvironmentVariable($var) }
}
$launch.Environment['Path']="$env:SystemRoot\System32;$env:SystemRoot"
$launch.Environment['USERPROFILE']="$run\home"
$launch.Environment['HOME']="$run\home"
$launch.Environment['HOMEDRIVE']=$run.Substring(0,2)
$launch.Environment['HOMEPATH']=$run.Substring(2) + '\home'
$launch.Environment['APPDATA']="$run\appdata"
$launch.Environment['LOCALAPPDATA']="$run\localappdata"
$launch.Environment['TEMP']="$run\temp"
$launch.Environment['TMP']="$run\temp"
if (-not $Factory) { $launch.Environment['DO_NOT_TRACK']='1' }
$launch.Environment['GIT_CEILING_DIRECTORIES']=$run
$launch.Environment['HTTP_PROXY']='http://127.0.0.1:1'
$launch.Environment['HTTPS_PROXY']='http://127.0.0.1:1'
$launch.Environment['NO_PROXY']='127.0.0.1,localhost'

$arguments = @(
    '--new-window',
    '--disable-background-networking','--disable-renderer-backgrounding',
    '--disable-background-timer-throttling','--disable-backgrounding-occluded-windows',
    '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    '--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=localhost,127.0.0.1',
    "--user-data-dir=$profile","--extensions-dir=$run\extensions"
)
if (-not $Factory) {
    $arguments += '--disable-telemetry','--skip-release-notes','--disable-updates'
}
if (-not $NoFolder) {
    # Never point this process at a caller-provided workspace.
    if (-not $Restricted) { $arguments += '--disable-workspace-trust' }
    $arguments += "$run\Практикум 7А & класс"
}
if (-not $UseSystemGraphics) { $arguments += '--disable-gpu' }
foreach ($value in $arguments) { $launch.ArgumentList.Add($value) }
$process = [Diagnostics.Process]::Start($launch)
try {
    $devTools = Join-Path $profile 'DevToolsActivePort'
    $limit = [DateTime]::UtcNow.AddSeconds(40)
    while (-not (Test-Path -LiteralPath $devTools)) {
        if ($process.HasExited -or [DateTime]::UtcNow -gt $limit) { throw 'Missing DevTools endpoint in test profile.' }
        Start-Sleep -Milliseconds 200
    }
    $target = Get-Content -LiteralPath $devTools
    $portNumber = [int]$target[0]
    if ($target[1] -notmatch '^/devtools/browser/[a-zA-Z0-9-]+$') { throw 'Invalid DevTools path.' }
    $endpoint = "ws://127.0.0.1:$portNumber" + $target[1]
    $distribution = if ($portable) { 'portable' } else { 'desktop' }
    $mode = if ($Restricted) { 'restricted' } elseif ($TryExample) { 'empty-lesson' } elseif ($NoFolder) { 'empty' } elseif ($Smoke) { 'smoke' } else { 'full' }
    $defaults = if ($Factory) { 'factory' } else { 'test' }
    $cpp = if ($SkipCpp) { 'skip' } else { 'include' }
    $graphics = if ($UseSystemGraphics) { 'system' } else { 'software' }
    & node "$PSScriptRoot\desktop.cjs" $Playwright $run $endpoint $profile $Code $manifest.version $distribution $mode $graphics $cpp $defaults
    if ($LASTEXITCODE -ne 0) { throw 'School desktop test failed.' }
}
finally {
    if (-not $process.WaitForExit(5000)) {
        $process.Kill($true)
        if (-not $process.WaitForExit(10000)) { throw 'The test instance did not exit.' }
    }
    $process.Dispose()
}
if ($portable -and (Get-ChildItem -LiteralPath "$source\data" -Force)) { throw 'Portable source profile changed.' }
