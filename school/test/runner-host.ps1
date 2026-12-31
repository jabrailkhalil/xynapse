#Requires -Version 7.4
# Exercise real VS Code terminals in a clean, offline profile.
param(
    [Parameter(Mandatory)][string]$Code,
    [string]$PythonHome,
    [string]$RuntimeRoot
)
$ErrorActionPreference = 'Stop'
$Code = (Resolve-Path -LiteralPath $Code).Path
if (!$RuntimeRoot -and !$PythonHome) { $RuntimeRoot=Join-Path (Split-Path -Parent $Code) 'resources\app' }
if ($RuntimeRoot) {
    $RuntimeRoot=(Resolve-Path -LiteralPath $RuntimeRoot).Path
    if (!(Test-Path -LiteralPath "$RuntimeRoot\school\python\python.exe")) { throw 'Expected a Light application directory.' }
} else {
    $PythonHome = (Resolve-Path -LiteralPath $PythonHome).Path
    if (!(Test-Path -LiteralPath "$PythonHome\python.exe")) { throw 'Expected a portable Python directory.' }
}
if (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $Code) 'data')) { throw 'Use an unlaunched desktop build without a portable data directory.' }
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
foreach ($dir in "$root\tmp","$root\tmp\qa") {
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    if ((Get-Item -LiteralPath $dir).LinkType) { throw 'Use a local scratch directory without links.' }
}
$testRoot = Join-Path "$root\tmp\qa" ('runner-host-' + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $testRoot | Out-Null
Write-Output "Runner fixture $testRoot"
foreach ($folder in 'school','profile\User','extensions','demo','work','home','appdata','localappdata','temp') {
    New-Item -ItemType Directory -Path (Join-Path $testRoot $folder) | Out-Null
}
if (!$RuntimeRoot) {
    Copy-Item -LiteralPath $PythonHome -Destination "$testRoot\school\python" -Recurse
    $RuntimeRoot=$testRoot
}
'{"name":"runner-fixture","version":"0.0.1","publisher":"local","engines":{"vscode":"^1.108.0"}}' | Set-Content -LiteralPath "$testRoot\demo\package.json" -Encoding utf8
'{"telemetry.telemetryLevel":"off","git.enabled":false,"extensions.autoUpdate":false,"update.mode":"none"}' | Set-Content -LiteralPath "$testRoot\profile\User\settings.json" -Encoding utf8
$child = @{}
foreach ($entry in Get-ChildItem Env:) {
    if ($entry.Name -match 'KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|FOLDER_ID|VSCODE|ELECTRON|XYNAPSE|CONTINUE_|GITHUB|GIT_|NODE_OPTIONS') { $child[$entry.Name]=$null }
}
$child.USERPROFILE="$testRoot\home"
$child.HOME=$child.USERPROFILE
$child.APPDATA="$testRoot\appdata"
$child.LOCALAPPDATA="$testRoot\localappdata"
$child.TEMP="$testRoot\temp"
$child.TMP=$child.TEMP
$child.XYNAPSE_GLOBAL_DIR="$testRoot\home\.xynapse"
$child.CONTINUE_GLOBAL_DIR=$child.XYNAPSE_GLOBAL_DIR
$child.XY_TEST_ROOT=$testRoot
$child.XY_TEST_APP_ROOT=$RuntimeRoot
$child.DO_NOT_TRACK='1'
$child.HTTP_PROXY='http://127.0.0.1:1'
$child.HTTPS_PROXY=$child.HTTP_PROXY
$flags=@(
    '--new-window','--disable-telemetry','--skip-welcome','--skip-release-notes','--disable-updates',
    '--disable-gpu','--disable-extensions','--disable-workspace-trust','--disable-background-networking',
    ('--user-data-dir="' + $testRoot + '\profile"'),('--extensions-dir="' + $testRoot + '\extensions"'),
    ('--extensionDevelopmentPath="' + $testRoot + '\demo"'),
    ('--extensionTestsPath="' + $PSScriptRoot + '\runner.host.cjs"'),
    ('"' + $testRoot + '\work"')
)
$p=Start-Process -FilePath $Code -ArgumentList $flags -Environment $child -WindowStyle Hidden -WorkingDirectory $testRoot -PassThru -RedirectStandardOutput "$testRoot\out.log" -RedirectStandardError "$testRoot\err.log"
if (!$p.WaitForExit(180000)) { $p.Kill($true); throw 'Runner test timed out' }
$result = Get-Content -Raw -LiteralPath "$testRoot\result.json" | ConvertFrom-Json
$result
if ($p.ExitCode -ne 0 -or $result[-1] -ne 'ok') {throw 'Inspect the isolated runner fixture logs.'}
