# Build Xynapse Assistant 1.1.5 for Windows x64

[User guide](../../../../docs/README.md) · [BVC 0.2.0](../../../../plugins/continue-main/packages/bvc/README.md) · [Desktop build](../../../../docs/BUILD.md)

The IDE includes the same extension shipped as a standalone VSIX. The build compiles the webview, extension and BVC SDK from this checkout. It reuses verified support files from Assistant 1.0.1 and the unchanged Windows runner and its license inventory from Assistant 1.1.4.

## Prepare a clean workspace

Use PowerShell 7.4+, Python 3.11+ and Node.js 22.21.1 on Windows x64. Start at the repository root in an isolated checkout with no personal configuration, model keys or Vite environment files. Use a short path. The installation steps replace package-local `node_modules` directories. The scripts need write access to `tmp` and `out`. Keep intermediate files local as they can contain absolute build paths.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$r = 'research/bvc-evaluation/pairwise/release'
$p = 'plugins/continue-main'
$w = 'tmp/assistant'
$stage = 'out/stable'
$name = 'xynapse-assistant-1.1.5-win32-x64.vsix'
$vsix = "$stage/$name"
$releases = 'https://github.com/jabrailkhalil/xynapse/releases/download'
New-Item -ItemType Directory -Force -Path $w, $stage | Out-Null
$base = "$w/xynapse-1.0.1.vsix"
$previous = "$w/xynapse-1.1.4.vsix"
Invoke-WebRequest "$releases/assistant-v1.0.1-bvc.0.1.1/xynapse-assistant-1.0.1-win32-x64.vsix" -OutFile $base
Invoke-WebRequest "$releases/assistant-v1.1.4-bvc.0.2.0-rc.2/xynapse-assistant-1.1.4-bvc.0.2.0-rc.2-win32-x64.vsix" -OutFile $previous
if ((Get-FileHash $base).Hash -ne 'dbd3dd96a8c27b7f09e6459a51bee21b5ab0bfeb69c4011e102693041a3021dd') { throw 'Unexpected support package' }
if ((Get-FileHash $previous).Hash -ne 'c7a6685152a44f73dc4ddcc93ff6bc02d7e531b37f6c7f801af9c3fb543f2da7') { throw 'Unexpected runtime package' }
$archive = [IO.Compression.ZipFile]::OpenRead((Resolve-Path $previous).Path)
try {
    foreach ($item in 'bin/xynapse.exe','licenses/Runtime-ThirdParty.txt') {
        $entry = $archive.GetEntry("extension/$item")
        $destination = Join-Path $w (Split-Path -Leaf $item)
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destination, $true)
    }
} finally { $archive.Dispose() }
$exe = "$w/xynapse.exe"
if ((Get-FileHash $exe).Hash -ne '9e6067af3e01e337c2cb4672428c71e27f061564a5a524b1862320814184aeae') { throw 'Unexpected runtime binary' }
```

For a fresh native build, use the [runner build script](./build_runtime.ps1) and [runtime dependency instructions](./README-runtime-deps.md). Generate the corresponding notices for that runner. A different toolchain or revision can change its hash.

## Compile the extension and SDK

The release used the dependency versions in each package lock. Add `--offline` to `npm ci` for an already populated cache. Keep install hooks disabled and build the linked packages in order.

```powershell
$env:SOURCE_DATE_EPOCH = '1798286400'
$env:GOMAXPROCS = '4'
$linked = 'config-types','config-yaml','fetch','llm-info','terminal-security','openai-adapters'
$dirs = @('.', 'packages/bvc') + @($linked | ForEach-Object { "packages/$_" }) + @('core','gui','extensions/vscode')
foreach ($dir in $dirs) {
    Push-Location -LiteralPath "$p/$dir"
    try {
        npm.cmd ci --ignore-scripts --include=dev --no-audit --no-fund
        if ($dir -eq 'packages/bvc') { npm.cmd test }
        elseif ($dir.StartsWith('packages/')) { npm.cmd run build }
    } finally { Pop-Location }
}
$packDir = (Resolve-Path $stage).Path
Push-Location -LiteralPath "$p/packages/bvc"
try { npm.cmd pack --offline --ignore-scripts --pack-destination $packDir } finally { Pop-Location }
python -B "$r/prepare_sqlite.py" --baseline $base --sqlite-dir "$p/core/node_modules/sqlite3"
npm.cmd --prefix "$p/core" run tsc:check
npm.cmd --prefix "$p/gui" run tsc:check
npm.cmd --prefix "$p/gui" run build
npm.cmd --prefix "$p/extensions/vscode" run vscode:prepublish
npm.cmd --prefix "$p/extensions/vscode" run tsc:check
```

## Package and verify the VSIX

The first VSIX serves as input to the [dependency inventory](./notices/README.md). Only the final archive includes both generated third-party notices. Retain the extension build metadata until verification finishes. The inventory records unresolved attribution gaps. It does not certify every license.

```powershell
$notes = "$w/notices"
$preflight = "$w/preflight"
python -B "$r/build_vsix.py" $base $preflight --runtime $exe --preflight
python -B "$r/notices/generate.py" --vsix "$preflight/$name" --work $notes --fetch
python -B "$r/build_vsix.py" $base $stage --runtime $exe `
    --runtime-notices "$w/Runtime-ThirdParty.txt" `
    --assistant-notices "$notes/Assistant-ThirdParty.txt"
python -B "$r/notices/generate.py" --vsix $vsix --work $notes --verify-embedded
Get-FileHash -Algorithm SHA256 -LiteralPath $vsix,"$stage/xynapse-bvc-0.2.0.tgz"
```

The packager verifies the inherited files, copied GUI assets, extension code, native runner, notices, version and absence of the VSIX pre-release flag. Archive timestamps can change the final hash. The desktop packager checks the exact published VSIX against its [manifest](../../../../vscode/build/xynapse-assistant.json).

## Exercise the installed software

Set `$code` to an official desktop VS Code executable and `$ide` to the installed Xynapse executable. Use a test environment without a personal portable profile. Each invocation creates a separate profile and a temporary project. The fixtures use a loopback provider. The `-Bundled` mode checks file hashes before loading the actual built-in extension.

```powershell
$qa = "$w/qa-" + [guid]::NewGuid().ToString('N').Substring(0,8)
python -B "$r/native_e2e.py" --vsix $vsix --scratch "$qa/native"
& "$r/test_host.ps1" -Code $code -Candidate $vsix -Scratch "$qa/vscode" -UsePlannerDefaults
& "$r/test_host.ps1" -Code $code -Candidate $vsix -Scratch "$qa/vscode" -ProfileFormat json
& "$r/test_host.ps1" -Code $code -Candidate $vsix -Scratch "$qa/vscode" -ProfileFormat both
& "$r/test_host.ps1" -Code $ide -Candidate $vsix -Scratch "$qa/ide" -Bundled -UsePlannerDefaults
```

The default profile includes BVC and Council. An older local YAML profile without `slashCommands` receives the same commands in memory. An explicit list takes precedence, including an empty list. The [native tests](./native-README.md) check protocol handling against fixtures. No provider account is required for these checks.
