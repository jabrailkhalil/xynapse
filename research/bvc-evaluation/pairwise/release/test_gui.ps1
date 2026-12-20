#Requires -Version 7.4
# From the repository root, with the GUI dependencies installed:
# pwsh -NoProfile -File ./research/bvc-evaluation/pairwise/release/test_gui.ps1 -Scratch ./tmp/bvc-lab
param(
    [Parameter(Mandatory = $true)][string]$Scratch,
    [ValidateRange(1, 8)][int]$Workers = 2,
    [string[]]$Tests = @('src')
)

$ErrorActionPreference = 'Stop'
$repository = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../..')).Path
$gui = Join-Path $repository 'plugins/continue-main/gui'
$node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
$vitest = Join-Path $gui 'node_modules/vitest/vitest.mjs'
if (!(Test-Path -LiteralPath $vitest -PathType Leaf)) {
    throw 'Vitest is missing from the GUI dependencies.'
}

# Vite reads these files independently of the child process environment.
foreach ($name in @('.env', '.env.local', '.env.test', '.env.test.local')) {
    if (Test-Path -LiteralPath (Join-Path $gui $name)) {
        throw 'Use a clean GUI checkout without local Vite environment files.'
    }
}
foreach ($test in $Tests) {
    if ($test -notmatch '^src(?:/[a-zA-Z0-9._-]+)*$' -or ($test -split '/') -contains '..') {
        throw 'Test filters must be paths under the GUI src directory.'
    }
}

$null = New-Item -ItemType Directory -Path $Scratch -Force
$testRoot = Join-Path (Resolve-Path -LiteralPath $Scratch).Path ('model-gui-' + [guid]::NewGuid().ToString('N'))
foreach ($dir in @('home/.xynapse', 'temp', 'appdata', 'localappdata')) {
    $null = New-Item -ItemType Directory -Path (Join-Path $testRoot $dir) -Force
}

# Preload the same guard in Vitest and its Node workers. Vite asks for
# localhost during setup, so answer it directly without querying DNS.
# This application-level guard is intended for trusted local mock tests.
$guard = Join-Path $testRoot 'offline.mjs'
@'
import net from "node:net";
import dgram from "node:dgram";
import dns from "node:dns";

function offline() {
  throw new Error("External requests are disabled in this GUI test run.");
}
net.Socket.prototype.connect = offline;
dgram.Socket.prototype.send = offline;
for (const key of ["resolve", "resolve4", "resolve6"]) {
  dns[key] = offline;
  dns.promises[key] = offline;
}
function localAddress(host, options) {
  if (host !== "localhost") return offline();
  const address = { address: "127.0.0.1", family: 4 };
  return options?.all ? [address] : address;
}
dns.promises.lookup = async (host, options) => localAddress(host, options);
dns.lookup = (host, options, callback) => {
  const local = localAddress(host, options);
  const done = typeof options === "function" ? options : callback;
  queueMicrotask(() => Array.isArray(local)
    ? done(null, local)
    : done(null, local.address, local.family));
};
const localFetch = globalThis.fetch;
if (localFetch) globalThis.fetch = async (...args) => {
  const address = String(args[0]?.url ?? args[0]);
  return address.startsWith("data:") ? localFetch(...args) : offline();
};
'@ | Set-Content -LiteralPath $guard -Encoding utf8 -NoNewline

# Inherit only the OS values needed to launch local tools. Never copy
# credential variables, caller NODE_OPTIONS, custom proxies or user paths.
$start = [System.Diagnostics.ProcessStartInfo]::new()
$start.FileName = $node
$start.WorkingDirectory = $gui
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
$start.Environment.Clear()
$homePath = Join-Path $testRoot 'home'
$toolPaths = @((Split-Path -Parent $node))
if ($IsWindows) {
    foreach ($name in @('SystemRoot', 'SystemDrive', 'WINDIR', 'ComSpec', 'PATHEXT', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE')) {
        $start.Environment[$name] = [Environment]::GetEnvironmentVariable($name)
    }
    $toolPaths += @((Join-Path $env:SystemRoot 'System32'), $env:SystemRoot)
    $start.Environment['HOMEDRIVE'] = [IO.Path]::GetPathRoot($homePath).TrimEnd('\')
    $start.Environment['HOMEPATH'] = $homePath.Substring(2)
} else {
    $toolPaths += @('/usr/bin', '/bin')
}
$start.Environment['PATH'] = $toolPaths -join [IO.Path]::PathSeparator
$start.Environment['HOME'] = $homePath
$start.Environment['USERPROFILE'] = $homePath
$start.Environment['USERNAME'] = 'GuiTests'
$start.Environment['USER'] = 'GuiTests'
$start.Environment['APPDATA'] = Join-Path $testRoot 'appdata'
$start.Environment['LOCALAPPDATA'] = Join-Path $testRoot 'localappdata'
$start.Environment['XDG_CONFIG_HOME'] = $start.Environment['APPDATA']
$start.Environment['XDG_CACHE_HOME'] = $start.Environment['LOCALAPPDATA']
$start.Environment['XYNAPSE_GLOBAL_DIR'] = Join-Path $homePath '.xynapse'
$start.Environment['CONTINUE_GLOBAL_DIR'] = $start.Environment['XYNAPSE_GLOBAL_DIR']
foreach ($name in @('TEMP', 'TMP', 'TMPDIR')) {
    $start.Environment[$name] = Join-Path $testRoot 'temp'
}
$start.Environment['NODE_ENV'] = 'test'
$start.Environment['NODE_OPTIONS'] = '--import=' + ([uri]$guard).AbsoluteUri
$start.Environment['NO_COLOR'] = '1'
$start.Environment['DO_NOT_TRACK'] = '1'
$start.Environment['CI'] = 'true'
foreach ($arg in @($vitest, 'run', '--silent', "--maxWorkers=$Workers", '--minWorkers=1', '--testTimeout=15000') + $Tests) {
    $start.ArgumentList.Add($arg)
}
Write-Output ("Isolated GUI run " + (Split-Path -Leaf $testRoot))
$process = [System.Diagnostics.Process]::Start($start)
try {
    $process.WaitForExit()
    $code = $process.ExitCode
} finally {
    $process.Dispose()
}
exit $code
