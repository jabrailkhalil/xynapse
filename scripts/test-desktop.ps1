#Requires -Version 7.4
# Pass Xynapse.exe from an isolated user installation or a clean portable
# extraction and a local node_modules/playwright directory. No browser
# download or provider credentials are needed. A fresh scratch directory
# receives the profile, report.json, screenshots and a copy of portable.
# Run a second time with -LegacyProfile for the pre-1.1.5 empty YAML profile.
param(
    [Parameter(Mandatory)][string]$Code,
    [Parameter(Mandatory)][string]$Playwright,
    [Parameter(Mandatory)][string]$Version,
    [Parameter(Mandatory)][string]$AssistantVersion,
    [switch]$LegacyProfile,
    [switch]$UseSystemGraphics,
    [switch]$NoFolder,
    [string]$Scratch = (Join-Path $PSScriptRoot '../tmp/desktop-qa')
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'This smoke test targets the Windows x64 desktop build.' }
$Code = (Resolve-Path -LiteralPath $Code).Path
$Playwright = (Resolve-Path -LiteralPath $Playwright).Path
$source = Split-Path -Parent $Code
if ((Split-Path -Leaf $Code) -ne 'Xynapse.exe') { throw 'Supply Xynapse.exe from the build under test.' }
$manifest = Get-Content -Raw -LiteralPath (Join-Path $source 'resources/app/package.json') | ConvertFrom-Json
$assistant = Get-Content -Raw -LiteralPath (Join-Path $source 'resources/app/extensions/xynapse-assistant/package.json') | ConvertFrom-Json
if ($manifest.version -ne $Version -or $assistant.version -ne $AssistantVersion) { throw 'Unexpected app or Assistant version.' }
New-Item -ItemType Directory -Force -Path $Scratch | Out-Null
$scratchPath = (Resolve-Path -LiteralPath $Scratch).Path
if ($scratchPath -eq $source -or $scratchPath.StartsWith(($source + '\'),[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Keep scratch files outside the installation or portable directory.'
}
$run = Join-Path $scratchPath ('ui-' + [guid]::NewGuid().ToString('N').Substring(0,12))
foreach ($dir in 'work','home','extensions','temp','appdata','localappdata') {
    New-Item -ItemType Directory -Path (Join-Path $run $dir) -Force | Out-Null
}
Write-Output "Smoke root $run"
if ($LegacyProfile) {
    $oldConfig = Join-Path $run 'home/.xynapse'
    New-Item -ItemType Directory -Path $oldConfig | Out-Null
    @('name: Xynapse Config','version: 1.0.0','schema: v1','models: []') |
        Set-Content -LiteralPath (Join-Path $oldConfig 'config.yaml') -Encoding utf8
}
$profile = "$run\profile"
$portable = Test-Path -LiteralPath (Join-Path $source 'data')
if ($portable) {
    if (Get-ChildItem -LiteralPath (Join-Path $source 'data') -Force) { throw 'Use an unlaunched portable build with empty data/.' }
    $copy = "$run\app"
    Copy-Item -LiteralPath $source -Destination $copy -Recurse -Force
    $Code = Join-Path $copy 'Xynapse.exe'
    $profile = Join-Path $copy 'data\user-data'
}
$settings = @{
    'telemetry.telemetryLevel'='off'
    'update.mode'='none'
    'extensions.autoUpdate'=$false
    'extensions.autoCheckUpdates'=$false
    'extensions.ignoreRecommendations'=$true
    'git.openRepositoryInParentFolders'='never'
    'terminal.integrated.defaultProfile.windows'='Command Prompt'
    'terminal.integrated.shellIntegration.enabled'=$false
}
New-Item -ItemType Directory -Path "$profile\User" -Force | Out-Null
$settings | ConvertTo-Json | Set-Content -LiteralPath "$profile\User\settings.json" -Encoding utf8
Set-Content -LiteralPath "$run\work\hello.txt" -Value 'Desktop smoke' -Encoding utf8

$childEnvironment = @{}
foreach ($item in Get-ChildItem Env:) {
    if ($item.Name -match 'KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|FOLDER_ID|VSCODE|ELECTRON|XYNAPSE|CONTINUE_|GITHUB|GIT_|NODE_OPTIONS') {
        $childEnvironment[$item.Name]=$null
    }
}
$childEnvironment.USERPROFILE="$run\home"
$childEnvironment.HOME=$childEnvironment.USERPROFILE
$childEnvironment.APPDATA="$run\appdata"
$childEnvironment.LOCALAPPDATA="$run\localappdata"
$childEnvironment.TEMP="$run\temp"
$childEnvironment.TMP=$childEnvironment.TEMP
$childEnvironment.XYNAPSE_GLOBAL_DIR="$run\home\.xynapse"
$childEnvironment.CONTINUE_GLOBAL_DIR=$childEnvironment.XYNAPSE_GLOBAL_DIR
$childEnvironment.DO_NOT_TRACK='1'
$childEnvironment.GIT_CEILING_DIRECTORIES=$run
$childEnvironment.HTTP_PROXY='http://127.0.0.1:1'
$childEnvironment.HTTPS_PROXY=$childEnvironment.HTTP_PROXY
$childEnvironment.NO_PROXY='127.0.0.1,localhost'

$arguments = @(
    '--locale=en-US','--new-window','--disable-telemetry','--skip-release-notes','--disable-updates',
    '--disable-workspace-trust','--disable-background-networking',
    '--disable-renderer-backgrounding','--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    '--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=localhost,127.0.0.1',
    ('--user-data-dir="' + $profile + '"'),('--extensions-dir="' + $run + '\extensions"')
)
if (-not $NoFolder) { $arguments += ('"' + $run + '\work"') }
if (-not $UseSystemGraphics) { $arguments = @('--disable-gpu') + $arguments }
$process = Start-Process -FilePath $Code -ArgumentList $arguments -Environment $childEnvironment -WindowStyle Hidden -WorkingDirectory $run -PassThru
try {
    $devTools = Join-Path $profile 'DevToolsActivePort'
    $limit = [DateTime]::UtcNow.AddSeconds(35)
    while (-not (Test-Path -LiteralPath $devTools)) {
        if ($process.HasExited -or [DateTime]::UtcNow -gt $limit) { throw 'Xynapse DevTools endpoint missing in isolated profile.' }
        Start-Sleep -Milliseconds 200
    }
    $target = Get-Content -LiteralPath $devTools
    $portNumber = [int]$target[0]
    if ($target[1] -notmatch '^/devtools/browser/[a-zA-Z0-9-]+$') { throw 'Invalid DevTools path.' }
    $endpoint = "ws://127.0.0.1:$portNumber" + $target[1]
    $scenario = if ($LegacyProfile) { 'previous-empty-profile' } else { 'new-profile' }
    $distribution = if ($portable) { 'portable' } else { 'desktop' }
    $workspaceMode = if ($NoFolder) { 'empty' } else { 'folder' }
    $graphics = if ($UseSystemGraphics) { 'system' } else { 'software' }
    & node (Join-Path $PSScriptRoot 'test-desktop.cjs') $Playwright $run $endpoint $profile $Code $Version $AssistantVersion $scenario $distribution $workspaceMode $graphics
    if ($LASTEXITCODE -ne 0) { throw 'Desktop smoke failed.' }
}
finally {
    if (-not $process.WaitForExit(5000)) {
        $process.Kill($true)
        if (-not $process.WaitForExit(10000)) { throw 'Isolated Xynapse process did not exit.' }
    }
}