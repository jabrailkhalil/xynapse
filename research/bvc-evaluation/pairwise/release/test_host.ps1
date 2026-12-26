#Requires -Version 7.4
param(
  [Parameter(Mandatory=$true)][string]$Code,
  [Parameter(Mandatory=$true)][string]$Candidate,
  [Parameter(Mandatory=$true)][string]$Scratch,
  [ValidateSet('yaml', 'json', 'both')][string]$ProfileFormat = 'yaml',
  [switch]$UsePlannerDefaults,
  [switch]$Bundled,
  [switch]$LocalProbe
)
$ErrorActionPreference = 'Stop'
if ($LocalProbe -and $ProfileFormat -ne 'yaml') { throw 'Local probe uses the YAML fixture' }
if ($UsePlannerDefaults -and $ProfileFormat -eq 'json') { throw 'The default planning commands use a YAML profile' }
$primaryModel = if ($LocalProbe) { 'qwen-coder-local' } else { 'gpt-4o-mini' }
$Code = (Resolve-Path -LiteralPath $Code).Path
$Candidate = (Resolve-Path -LiteralPath $Candidate).Path
New-Item -ItemType Directory -Force -Path $Scratch | Out-Null
$testRoot = Join-Path (Resolve-Path -LiteralPath $Scratch).Path ("host-" + [guid]::NewGuid().ToString("N"))
foreach ($dir in @('profile\User','extensions','work\src','home\.xynapse','temp','appdata','localappdata')) {
    New-Item -ItemType Directory -Path (Join-Path $testRoot $dir) -Force | Out-Null
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($Candidate, (Join-Path $testRoot 'vsix'))
$extensionPath = Join-Path $testRoot 'vsix\extension'
if ($Bundled) {
    $builtIn = Join-Path (Split-Path -Parent $Code) 'resources\app\extensions\xynapse-assistant'
    foreach ($file in Get-ChildItem -LiteralPath $extensionPath -Recurse -File) {
        $relative = [IO.Path]::GetRelativePath($extensionPath, $file.FullName)
        $actual = Get-FileHash -LiteralPath (Join-Path $builtIn $relative) -Algorithm SHA256
        if ($actual.Hash -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {
            throw "Bundled file differs from VSIX: $relative"
        }
    }
    # A separate, empty development extension lets the test exercise the
    # copy built into the IDE instead of shadowing it with the VSIX.
    $extensionPath = (New-Item -ItemType Directory -Path "$testRoot\probe").FullName
    @{ name = 'host-probe'; publisher = 'xynapse-tests'; version = '0.0.1'; engines = @{ vscode = '*' } } |
        ConvertTo-Json | Set-Content -LiteralPath "$extensionPath\package.json" -Encoding utf8
}
$fixture = Join-Path $testRoot 'host.cjs'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'host.cjs') -Destination $fixture
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$listener.Start()
$portNo = $listener.LocalEndpoint.Port
$listener.Stop()
$settings = @{
  "telemetry.telemetryLevel" = "off"
  "update.mode" = "none"
  "extensions.autoUpdate" = $false
  "extensions.autoCheckUpdates" = $false
  "extensions.ignoreRecommendations" = $true
  "git.enabled" = $false
  "workbench.startupEditor" = "none"
  "xynapse.enableNextEdit" = $false
  "xynapse.showInlineTip" = $false
  "xynapse.pauseCodebaseIndexOnStart" = $true
}
$settings | ConvertTo-Json | Set-Content -Path "$testRoot\profile\User\settings.json" -Encoding utf8
Set-Content -Path "$testRoot\work\src\parser.ts" -Value "export const parseLimit = (n?: number | null) => n || 25;" -Encoding utf8
if ($ProfileFormat -ne 'json') {
@"
name: BVC test
version: 1.0.0
schema: v1
allowAnonymousTelemetry: false
models:
  - name: BVC host fixture
    provider: openai
    model: $primaryModel
    apiBase: http://127.0.0.1:$portNo/v1/
    apiKey: fake-test-value
    roles: [chat]
  - name: Folder fixture
    provider: yandex_gpt
    model: yandexgpt-5-pro
    apiBase: http://127.0.0.1:$portNo/yandex/v1/
    apiKey: '$([char]36)YANDEX_API_KEY'
    requestOptions:
      extraBodyProperties:
        folderId: bvc-fixture-folder
    roles: [chat]
slashCommands:
  - name: bvc
    description: Run the BVC host test
  - name: council
    description: Run the Council host test
"@ | Set-Content -Path "$testRoot\home\.xynapse\config.yaml" -Encoding utf8
if ($UsePlannerDefaults) {
    $profilePath = Join-Path $testRoot 'home\.xynapse\config.yaml'
    $yaml = Get-Content -Raw -LiteralPath $profilePath
    $yaml.Substring(0, $yaml.IndexOf('slashCommands:')) |
        Set-Content -LiteralPath $profilePath -Encoding utf8
}
}
if ($ProfileFormat -ne 'yaml') {
  $title = if ($ProfileFormat -eq 'json') { 'BVC host fixture' } else { 'Inactive JSON model' }
  @{
    allowAnonymousTelemetry = $false
    models = @(@{
      title = $title
      provider = 'openai'
      model = 'gpt-4o-mini'
      apiBase = "http://127.0.0.1:$portNo/v1/"
      apiKey = 'fake-test-value'
    }, @{
      title = 'Folder fixture'
      provider = 'yandex_gpt'
      model = 'gpt://bvc-fixture-folder/yandexgpt-5.1'
      apiBase = "http://127.0.0.1:$portNo/yandex/v1/"
      apiKey = '$YANDEX_API_KEY'
      requestOptions = @{extraBodyProperties = @{folderId = 'bvc-fixture-folder'}}
    })
    slashCommands = @(
      @{name = 'bvc'; description = 'Run the BVC host test'}
      @{name = 'council'; description = 'Run the Council host test'}
    )
  } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath "$testRoot\home\.xynapse\config.json" -Encoding utf8
}

# Override only the environment of the isolated child process.
$testEnvironment = @{}
foreach ($entry in Get-ChildItem Env:) {
    if ($entry.Name -match 'KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|FOLDER_ID|VSCODE_|NODE_OPTIONS|ELECTRON_RUN_AS_NODE|XYNAPSE|CONTINUE_') {
        $testEnvironment[$entry.Name] = $null
    }
}
$testEnvironment.NODE_ENV = 'test'
$testEnvironment.BVC_TEST_ROOT = $testRoot
$testEnvironment.BVC_TEST_PORT = "$portNo"
$testEnvironment.BVC_TEST_FORMAT = $ProfileFormat
$testEnvironment.BVC_TEST_BUNDLED = if ($Bundled) { $builtIn } else { $null }
$testEnvironment.BVC_TEST_LOCAL_KEY = $null
if ($LocalProbe) {
    $localFile = Join-Path (Resolve-Path -LiteralPath $Scratch).Path 'local.key'
    $probeKey = (Get-Content -Raw -LiteralPath $localFile).Trim()
    if (!$probeKey -or $probeKey -match '\s') { throw 'Invalid temporary local test credential' }
    $testEnvironment.BVC_TEST_LOCAL_KEY = $probeKey
}
$testEnvironment.YANDEX_API_KEY = 'test-fixture-env-' + [guid]::NewGuid().ToString('N')
$testEnvironment.USERPROFILE = "$testRoot\home"
$testEnvironment.HOME = $testEnvironment.USERPROFILE
$testEnvironment.APPDATA = "$testRoot\appdata"
$testEnvironment.LOCALAPPDATA = "$testRoot\localappdata"
$testEnvironment.TEMP = "$testRoot\temp"
$testEnvironment.TMP = $testEnvironment.TEMP
$testEnvironment.XYNAPSE_GLOBAL_DIR = "$testRoot\home\.xynapse"
$testEnvironment.CONTINUE_GLOBAL_DIR = $testEnvironment.XYNAPSE_GLOBAL_DIR
$testEnvironment.DO_NOT_TRACK = '1'
$testEnvironment.HTTP_PROXY = 'http://127.0.0.1:1'
$testEnvironment.HTTPS_PROXY = $testEnvironment.HTTP_PROXY
$testEnvironment.NO_PROXY = 'localhost,127.0.0.1'
$arguments = @(
  '--new-window','--disable-telemetry','--skip-welcome','--skip-release-notes','--disable-updates',
  '--disable-gpu','--disable-extensions','--disable-workspace-trust',
  ('--user-data-dir="' + $testRoot + '\profile"'),
  ('--extensions-dir="' + $testRoot + '\extensions"'),
  ('--extensionDevelopmentPath="' + $extensionPath + '"'),
  ('--extensionTestsPath="' + $fixture + '"'),
  ('"' + $testRoot + '\work"')
)
Write-Output $testRoot
$process = Start-Process -FilePath $Code -ArgumentList $arguments -Environment $testEnvironment -WindowStyle Hidden -PassThru -WorkingDirectory $testRoot -RedirectStandardOutput "$testRoot\out.log" -RedirectStandardError "$testRoot\err.log"
$timeoutMs = if ($LocalProbe) { 360000 } else { 120000 }
if (-not $process.WaitForExit($timeoutMs)) {
  $process.Kill()
  throw 'Isolated test host exceeded its time limit'
}
$result = Get-Content -Raw -LiteralPath "$testRoot\test.json" | ConvertFrom-Json
$result | Select-Object -Property version,extension,completed,ok,lastOutcome,localProbe | ConvertTo-Json -Depth 4
if ($process.ExitCode -ne 0 -or -not $result.ok) {
    throw 'Test host did not report success. See the isolated profile logs.'
}
