#Requires -Version 7.4
# Run only under a standard Windows account in a writable copy of this test tree.
param(
    [Parameter(Mandatory)][string]$Code,
    [Parameter(Mandatory)][string]$Playwright,
    [string]$Archive,
    [switch]$CrashRecovery,
    [switch]$TwoCpus,
    [switch]$TerminalOnly
)
$ErrorActionPreference = 'Stop'
$person = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if ($person.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'The classroom test needs a standard Windows account.'
}
$code = (Resolve-Path -LiteralPath $Code).Path
$pw = (Resolve-Path -LiteralPath $Playwright).Path
$tools = Join-Path (Split-Path -Parent $code) 'resources\app\school'
$python = Join-Path $tools 'python\python.exe'
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$hostProcess = [Diagnostics.Process]::GetCurrentProcess()
$originalMask = $hostProcess.ProcessorAffinity
Push-Location -LiteralPath $root
try {
    if ($TwoCpus) {
        $allowed = $originalMask.ToInt64()
        $first = $allowed -band (-$allowed)
        $remaining = $allowed -bxor $first
        if (!$remaining) { throw 'At least two available logical processors are required.' }
        $second = $remaining -band (-$remaining)
        $hostProcess.ProcessorAffinity = [IntPtr]($first -bor $second)
        Write-Output "Test process affinity mask $($hostProcess.ProcessorAffinity.ToInt64())"
    }
    & $python -I -B -X utf8 school/test/runtime_windows.py (Split-Path -Parent $code) --require-standard
    if ($LASTEXITCODE -ne 0) { throw 'Turtle or wheel installation failed' }
    & $python -I -B -X utf8 school/test/python_session_test.py
    if ($LASTEXITCODE -ne 0) { throw 'Python session failed' }
    & $python -I -B -X utf8 school/test/publish_packages_test.py
    if ($LASTEXITCODE -ne 0) { throw 'Package rollback failed' }
    $env:XY_TEST_PYTHON = $python
    $env:XY_TEST_CPP = Join-Path $tools 'cpp\bin\g++.exe'
    $env:ELECTRON_RUN_AS_NODE = '1'
    try {
        & $code --test --test-concurrency=1 "$root\school\test\documents.test.cjs" "$root\school\test\runner.test.cjs" "$root\school\test\packages.test.cjs" | Out-String
        if ($LASTEXITCODE -ne 0) { throw 'Runtime tests failed' }
    } finally {
        Remove-Item Env:ELECTRON_RUN_AS_NODE
        Remove-Item Env:XY_TEST_CPP
        Remove-Item Env:XY_TEST_PYTHON
    }
    # Keep unrelated checks running so a failure produces a complete report.
    $failures = [Collections.Generic.List[string]]::new()
    function Invoke-ClassroomScenario([scriptblock]$Scenario) {
        try {
            & $Scenario
        } catch {
            $failures.Add(($_.Exception.Message + ' ' + $Scenario.ToString()))
            Write-Output $failures[-1]
        }
    }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Code $code -Playwright $pw -UseSystemGraphics -Terminal }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Code $code -Playwright $pw -UseSystemGraphics -PortableProfile -Terminal }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Code $code -Playwright $pw -UseSystemGraphics -Session }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Code $code -Playwright $pw -UseSystemGraphics -Library }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Code $code -Playwright $pw -UseSystemGraphics -PortableProfile -Session }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Code $code -Playwright $pw -UseSystemGraphics -PortableProfile -Library }
    if ($TerminalOnly) {
        Invoke-ClassroomScenario { & .\school\test\simple.ps1 -RunMenu -UseSystemGraphics -Code $code -Playwright $pw }
        Invoke-ClassroomScenario { & .\school\test\desktop.ps1 -Restricted -UseSystemGraphics -Code $code -Playwright $pw }
        if ($failures.Count) { throw ($failures -join [Environment]::NewLine) }
        return
    }
    Invoke-ClassroomScenario { & .\school\test\runner-host.ps1 -Code $code }
    if ($Archive) {
        Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Archive $Archive -Playwright $pw -UseSystemGraphics }
        Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Archive $Archive -Playwright $pw -Library }
    }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Zoom -Relaunch -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Zoom -Relaunch -PortableProfile -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -ProtectedFile Zone -PortableProfile -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -ProtectedFile Policy -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -DirectFile -Relaunch -PortableProfile -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -DirectFile -Relaunch -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -RunMenu -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -LastTab -Relaunch -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -LastTab -Relaunch -PortableProfile -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Recover -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Recover -PortableProfile -UseSystemGraphics -Code $code -Playwright $pw }
    if ($CrashRecovery) {
        Invoke-ClassroomScenario { & .\school\test\simple.ps1 -CrashRecovery -UseSystemGraphics -Code $code -Playwright $pw }
        if ($Archive) {
            Invoke-ClassroomScenario { & .\school\test\simple.ps1 -CrashRecovery -Archive $Archive -Playwright $pw }
        }
    }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Factory -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -Edges -Relaunch -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -PortableProfile -Edges -Relaunch -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1  -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\simple.ps1 -PortableProfile   -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\desktop.ps1  -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\desktop.ps1 -Restricted -UseSystemGraphics -Code $code -Playwright $pw }
    Invoke-ClassroomScenario { & .\school\test\desktop.ps1 -NoFolder -Factory -TryDraft -UseSystemGraphics -Code $code -Playwright $pw }
    if ($failures.Count) { throw ($failures -join [Environment]::NewLine) }
} finally {
    if ($TwoCpus) { $hostProcess.ProcessorAffinity = $originalMask }
    Pop-Location
}
