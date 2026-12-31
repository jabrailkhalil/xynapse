#Requires -Version 7.4
# Launch a desktop installation or extract a trusted release ZIP into its own
# fresh folder. Never launch an existing portable profile with this harness.
# -Factory opens Start, chooses Python and exits without edits or settings.
# -Zoom checks UI and editor zoom independently, optionally across restarts.
# -Edges tests keyboard shortcuts, dirty drafts, collisions and a 640px editor.
# -LastTab covers closing, cancelling, saving and discarding the last file.
# -Recover exits with an unsaved draft and checks it after relaunch.
# -CrashRecovery interrupts only this disposable instance after a verified backup.
# -RunMenu exercises the split button, hidden terminal output and Stop.
# -Terminal checks a real interactive shell and a separate program terminal.
# -DirectFile opens a disposable file from a different distribution, with
# normal workspace trust and no user settings in the new editor profile.
# With -Relaunch it opens a sibling file in a new window under the same profile.
# -ProtectedFile covers Windows Internet zone metadata or an explicit policy.
# Add -Relaunch to reopen just that disposable profile after a normal exit.
# -PortableProfile uses a fresh VSCODE_PORTABLE location and verifies data\Projects.
# -Archive exercises discovery of the real data directory without profile flags.
[CmdletBinding(DefaultParameterSetName='Installed')]
param(
    [Parameter(Mandatory, ParameterSetName='Installed')][string]$Code,
    [Parameter(Mandatory, ParameterSetName='Archive')][string]$Archive,
    [Parameter(Mandatory)][string]$Playwright,
    [switch]$UseSystemGraphics,
    [switch]$Factory,
    [switch]$Features,
    [switch]$Actors,
    [ValidateSet('on','off')][string]$Economy,
    [switch]$Edges,
    [switch]$Zoom,
    [switch]$Session,
    [switch]$Terminal,
    [switch]$Library,
    [switch]$Relaunch,
    [switch]$PortableProfile,
    [switch]$LastTab,
    [switch]$RunMenu,
    [switch]$Recover,
    [switch]$CrashRecovery,
    [switch]$DirectFile,
    [ValidateSet('Zone','Policy')][string]$ProtectedFile
)
$ErrorActionPreference = 'Stop'
if ($CrashRecovery -and ($Factory -or $Edges -or $Zoom -or $Session -or $Terminal -or $Library -or
    $Relaunch -or $LastTab -or $RunMenu -or $Recover -or $DirectFile -or $ProtectedFile)) {
    throw 'Use -CrashRecovery as a standalone test.'
}
if ($ProtectedFile) {
    if ($Relaunch) { throw 'Use -ProtectedFile without -Relaunch.' }
    $DirectFile = $true
}
if ($Zoom -and ($Factory -or $Edges -or $LastTab -or $RunMenu -or $Recover -or $DirectFile)) {
    throw 'Use -Zoom separately from other test scenarios.'
}
if ($DirectFile -and ($Factory -or $Edges -or $LastTab -or $RunMenu -or $Recover)) {
    throw 'Use -DirectFile separately from the other test scenarios.'
}
if ($LastTab -and ($Factory -or $Edges)) { throw 'Use -LastTab separately from -Factory and -Edges.' }
if ($Factory -and ($Edges -or $Relaunch)) { throw 'Use -Factory on its own.' }
if (-not $IsWindows -or -not [Environment]::Is64BitOperatingSystem) {
    throw 'The classroom UI test requires Windows x64.'
}
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$qa = Join-Path $root 'tmp\qa'
foreach ($dir in "$root\tmp",$qa) {
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    if ((Get-Item -LiteralPath $dir).LinkType) { throw 'Use a local scratch directory without links.' }
}
$run = Join-Path $qa ('simple-' + [guid]::NewGuid().ToString('N').Substring(0,12))
if ($Archive) {
    $run += ' Мой класс'
    $Archive = (Resolve-Path -LiteralPath $Archive).Path
    New-Item -ItemType Directory -Path $run | Out-Null
    [IO.Compression.ZipFile]::ExtractToDirectory($Archive, $run)
    if (!(Test-Path -LiteralPath "$run\data" -PathType Container) -or
        @(Get-ChildItem -LiteralPath "$run\data" -Force).Count) { throw 'Expected an empty Portable data folder.' }
    $Code = Join-Path $run 'XynapseLight.exe'
    $PortableProfile = $true
}
$Code = (Resolve-Path -LiteralPath $Code).Path
$Playwright = (Resolve-Path -LiteralPath $Playwright).Path
$install = Split-Path -Parent $Code
if ((Split-Path -Leaf $Code) -ne 'XynapseLight.exe' -or (!$Archive -and (Test-Path -LiteralPath "$install\data"))) {
    throw 'Pass XynapseLight.exe from a desktop installation without a portable data directory.'
}
$resources = "$install\resources\app"
if (-not (Test-Path -LiteralPath "$resources\extensions\xynapse-school\package.json")) {
    throw 'School extension missing from this build.'
}
if (Test-Path -LiteralPath "$resources\extensions\xynapse-assistant") { throw 'Assistant is present.' }
if (-not (Test-Path -LiteralPath "$Playwright\package.json")) { throw 'Pass a local Playwright module.' }
$version = (Get-Content -Raw -LiteralPath "$resources\package.json" | ConvertFrom-Json).version
if ($qa -eq $install -or $qa.StartsWith(($install + '\'), [StringComparison]::OrdinalIgnoreCase)) {
    throw 'The scratch folder must be outside the installation.'
}
if (!$Archive) { New-Item -ItemType Directory -Path $run | Out-Null }
foreach ($dir in 'home\Documents','extensions','temp','appdata','localappdata') {
    New-Item -ItemType Directory -Path (Join-Path $run $dir) -Force | Out-Null
}
Write-Output "School UI test root $run"
$profile = "$run\profile"
$launch = [Diagnostics.ProcessStartInfo]::new($Code)
$launch.UseShellExecute = $false
$launch.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
$launch.CreateNoWindow = $true
$launch.WorkingDirectory = $run
# Omit inherited editor, provider, Node and Python configuration.
$launch.Environment.Clear()
foreach ($var in 'SystemRoot','SystemDrive','windir','ComSpec','PATHEXT','PROCESSOR_ARCHITECTURE',
    'ProgramFiles','ProgramFiles(x86)','ProgramW6432','ProgramData','ALLUSERSPROFILE','PUBLIC',
    'NUMBER_OF_PROCESSORS','OS','USERNAME','USERDOMAIN','COMPUTERNAME') {
    $value = [Environment]::GetEnvironmentVariable($var)
    if ($value) { $launch.Environment[$var]=$value }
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
$launch.Environment['GIT_CEILING_DIRECTORIES']=$run
$launch.Environment['HTTP_PROXY']='http://127.0.0.1:1'
$launch.Environment['HTTPS_PROXY']='http://127.0.0.1:1'
$launch.Environment['NO_PROXY']='127.0.0.1,localhost'
if ($PortableProfile) {
    if (!$Archive) {
        New-Item -ItemType Directory -Path "$run\data" | Out-Null
        $launch.Environment['VSCODE_PORTABLE']="$run\data"
    }
    $profile = "$run\data\user-data"
}

$arguments = @(
    '--new-window','--disable-background-networking','--disable-renderer-backgrounding',
    '--disable-background-timer-throttling','--disable-backgrounding-occluded-windows',
    '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',
    '--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=localhost,127.0.0.1'
)
if (!$Archive) { $arguments += "--user-data-dir=$profile" }
if (-not $PortableProfile) { $arguments += "--extensions-dir=$run\extensions" }
if (-not $UseSystemGraphics) { $arguments += '--disable-gpu' }
if ($Economy) {
    New-Item -ItemType Directory -Path "$profile\User" -Force | Out-Null
    @{ 'xynapseLight.economy' = $Economy } | ConvertTo-Json | Set-Content -LiteralPath "$profile\User\settings.json" -Encoding utf8
}
if ($DirectFile) {
    $defaults = (Get-Content -Raw -LiteralPath "$resources\product.json" | ConvertFrom-Json).configurationDefaults
    if ($arguments -contains '--disable-workspace-trust' -or
        $defaults.'security.workspace.trust.enabled' -eq $false -or
        (Test-Path -LiteralPath "$profile\User\settings.json")) {
        throw 'Direct-file tests require a new profile with workspace trust enabled.'
    }
    $oldProjects = Join-Path $run '1.108.3\data\Projects'
    New-Item -ItemType Directory -Path $oldProjects -Force | Out-Null
    $directPath = Join-Path $oldProjects 'Программа.py'
    [IO.File]::WriteAllText($directPath, ('print(1)' + [char]10), [Text.UTF8Encoding]::new($false))
    if ($ProtectedFile -eq 'Zone') {
        Set-Content -LiteralPath $directPath -Stream 'Zone.Identifier' -Value "[ZoneTransfer]`r`nZoneId=3" -Encoding ascii
    } elseif ($ProtectedFile -eq 'Policy') {
        New-Item -ItemType Directory -Path "$profile\User" -Force | Out-Null
        '{"security.workspace.trust.emptyWindow":false}' | Set-Content -LiteralPath "$profile\User\settings.json" -Encoding utf8
    }
    $arguments += (Resolve-Path -LiteralPath $directPath).Path
}
foreach ($arg in $arguments) { $launch.ArgumentList.Add($arg) }
$graphics = if ($UseSystemGraphics) { 'system' } else { 'software' }
$modes = if ($Actors) { 'actors' } elseif ($Features -and $Economy -eq 'on') { 'economy-tools' } elseif ($Economy) { "measure-$Economy" } elseif ($Features) { 'features' } elseif ($Terminal) { 'terminal' } elseif ($Session) { 'session' } elseif ($Library) { 'library' } elseif ($Zoom) {
    if ($Relaunch) { 'zoom','zoom-relaunch' } else { 'zoom' }
} elseif ($ProtectedFile) {
    'protected-' + $ProtectedFile.ToLowerInvariant()
} elseif ($DirectFile) {
    if ($Relaunch) { 'direct-file','direct-sibling' } else { 'direct-file' }
} elseif ($CrashRecovery) { 'interrupt','recover-after-interrupt'
} elseif ($Recover) { 'dirty-exit','recover' } elseif ($RunMenu) { 'run-menu' } elseif ($LastTab) {
    if ($Relaunch) { 'last-tab','last-tab-relaunch' } else { 'last-tab' }
} elseif ($Factory) { 'factory' } elseif ($Relaunch) { 'edges','relaunch' } elseif ($Edges) { 'edges' } else { 'full' }
$previousEndpoint = ''
foreach ($mode in $modes) {
    if ($mode -eq 'direct-sibling') {
        if (-not $launch.ArgumentList.Remove($directPath)) { throw 'Unexpected standalone file argument.' }
        $sibling = Join-Path $oldProjects 'main.py'
        [IO.File]::WriteAllText($sibling, 'print(2)', [Text.UTF8Encoding]::new($false))
        $launch.ArgumentList.Add($sibling)
    }
    if ($mode -in 'zoom-relaunch','relaunch','last-tab-relaunch','recover','recover-after-interrupt') { [void]$launch.ArgumentList.Remove('--new-window') }
    $devTools = Join-Path $profile 'DevToolsActivePort'
    # Reading a stale file while Chromium replaces it can deny Windows write
    # access. Retire only the previous endpoint in this test's own profile.
    if ($previousEndpoint -and (Test-Path -LiteralPath $devTools -PathType Leaf)) {
        $stale = Get-Item -LiteralPath $devTools -Force
        if ($stale.LinkType -or $stale.DirectoryName -ne $profile -or
            (Get-Item -LiteralPath $profile).LinkType -or
            @(Get-Content -LiteralPath $devTools)[1] -ne $previousEndpoint) {
            throw 'Unexpected endpoint in the disposable profile.'
        }
        Remove-Item -LiteralPath $devTools
    }
    $started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $process = [Diagnostics.Process]::Start($launch)
    try {
        $limit = [DateTime]::UtcNow.AddSeconds(40)
        do {
            if ($process.HasExited -or [DateTime]::UtcNow -gt $limit) {
                throw 'Missing DevTools endpoint in the isolated profile.'
            }
            Start-Sleep -Milliseconds 180
            $target = @(Get-Content -LiteralPath $devTools -ErrorAction SilentlyContinue)
        } until ($target.Count -ge 2 -and $target[1] -ne $previousEndpoint)
        if ($target[1] -notmatch '^/devtools/browser/[a-zA-Z0-9-]+$') { throw 'Invalid DevTools path.' }
        $previousEndpoint = $target[1]
        $endpoint = 'ws://127.0.0.1:' + [int]$target[0] + $target[1]
        & node "$PSScriptRoot\simple.cjs" $Playwright $run $endpoint $version $graphics $mode $process.Id $started
        if ($LASTEXITCODE -ne 0) { throw "School UI test failed in $mode. See reports in $run" }
        if ($mode -eq 'interrupt') {
            # Only the Process object we started, with a unique, disposable
            # profile and a matching DevTools endpoint. Never use process names.
            if ($process.HasExited -or $process.MainModule.FileName -ne $Code -or
                (Split-Path -Parent $run) -ne $qa -or @(Get-Content -LiteralPath $devTools)[1] -ne $previousEndpoint) {
                throw 'Could not verify the isolated test instance.'
            }
            $process.Kill($true)
        }
        if (-not $process.WaitForExit(8000)) { throw 'The editor did not exit normally.' }
    } finally {
        # Never close a user window or terminate by executable name.
        if (-not $process.HasExited) {
            $process.Kill($true)
            if (-not $process.WaitForExit(10000)) { throw 'The test instance did not exit.' }
        }
        $process.Dispose()
    }
}
