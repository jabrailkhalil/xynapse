# Package Xynapse Assistant 1.1.4 for Windows x64

[Release assets](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.1.4-bvc.0.2.0-rc.2) · [Release notes](../../../../docs/ASSISTANT-1.1.4.md) · [Recorded example checks](../planning-benefit/README.md)

The extension uses the BVC 0.2.0-rc.2 sources in this tag. The packager inherits support files and binary dependencies from the pinned 1.0.1 VSIX. The portable build replaces the complete built-in Assistant in the original Xynapse 1.108.0 shell and adds the [Electron license](notices/LICENSE.electron.txt). The shell and inherited native dependencies are reused as published binaries.

## Inputs and verification

Use PowerShell 7.4+, Python 3.11+ and a fresh workspace on Windows x64. Start at the repository root. Keep the two original files at the following local paths or change the variables to point to identical copies.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$r = 'research/bvc-evaluation/pairwise/release'
$b = 'research/bvc-evaluation/pairwise/planning-benefit'
$p = 'plugins/continue-main'
$w = 'tmp/bvc-lab'
$baseVsix = "$w/xynapse-1.0.1.vsix"
$baseZip = "$w/Xynapse-portable-win32-x64-1.108.0.zip"
$name = 'xynapse-assistant-1.1.4-bvc.0.2.0-rc.2-win32-x64.vsix'
$zipName = 'Xynapse-portable-win32-x64-1.108.0-assistant-1.1.4-bvc.0.2.0-rc.2.zip'
Get-FileHash -Algorithm SHA256 -LiteralPath $baseVsix,$baseZip
```

| Input | Required SHA-256 |
| --- | --- |
| [Assistant 1.0.1 VSIX](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.0.1-bvc.0.1.1) | `dbd3dd96a8c27b7f09e6459a51bee21b5ab0bfeb69c4011e102693041a3021dd` |
| [Xynapse 1.108.0 portable ZIP](https://github.com/jabrailkhalil/xynapse/releases/tag/v1.108.0) | `9823e7156ed6a10e000b9e7b972bee596fbf7f52e9d79a6cb630d7667b2200d3` |

To check an existing release pair, compare the two new files’ hashes with the release record. Then run the archive verifier with their actual paths. It checks every portable member against the shell, the supplied VSIX and the pinned Electron notice. This step does not launch either application.

```powershell
$stage = "$w/final"
$vsix = "$stage/$name"
$zip = "$stage/$zipName"
Get-FileHash -Algorithm SHA256 -LiteralPath $vsix,$zip
python -B "$r/build_portable.py" --verify-only $baseZip $vsix $zip
```

## Build the webview and extension

For a fresh build, assign `$stage` to a new directory and set `$vsix` and `$zip` again as above. Use a disposable copy of the tagged sources, with dependencies restored from the individual lockfiles, short paths, a clean profile and no Vite environment files or model credentials. Git LFS may be needed for large source assets. For a build without Git metadata use a source export outside any Git checkout. The native CLI embeds the current revision when one is available.

The commands use Node.js 22.21.1 and npm with a populated local cache. `npm ci` replaces each package’s `node_modules` directory. The explicit builds run after installation with install hooks disabled.

```powershell
$env:SOURCE_DATE_EPOCH = '1797744405'
$env:GOMAXPROCS = '4'
$linked = 'config-types','config-yaml','fetch','llm-info','terminal-security','openai-adapters'
$dirs = @('.', 'packages/bvc') + @($linked | ForEach-Object { "packages/$_" }) + @('core','gui','extensions/vscode')
foreach ($dir in $dirs) {
    Push-Location -LiteralPath "$p/$dir"
    try {
        npm.cmd ci --offline --ignore-scripts --include=dev --no-audit --no-fund
        if ($dir -eq 'packages/bvc') { npm.cmd test }
        elseif ($dir.StartsWith('packages/')) { npm.cmd run build }
    } finally { Pop-Location }
}
python -B "$r/prepare_sqlite.py" --baseline $baseVsix --sqlite-dir "$p/core/node_modules/sqlite3"
python -B "$b/verify.py" "$b/qwen.json"
python -B "$b/verify.py" "$b/yandex.json"
node --test "$b/bench.test.mjs"
node "$b/order-check.mjs"
node "$b/sync-demo.mjs" --check
node "$b/build-demo.mjs" "$w/BVC-demo-1.1.4.html"
npm.cmd --prefix "$p/core" run tsc:check
npm.cmd --prefix "$p/gui" run tsc:check
npm.cmd --prefix "$p/gui" run build
npm.cmd --prefix "$p/extensions/vscode" run vscode:prepublish
npm.cmd --prefix "$p/extensions/vscode" run tsc:check
```

Retain the extension’s `build/meta.json`, generated build timestamp and `out/extension.js` for the inventory check. Keep these build inputs and logs local because they can contain absolute paths.

## Build the runtime and package both archives

Use a prepared Windows GNU Rust toolchain, the matching linker and a clean Cargo environment. Supply a flat cache of the locked crates and the pinned notice sources. See [runtime dependencies](README-runtime-deps.md) and [Assistant dependency notices](notices/README.md) for cache preparation, provenance and remaining attribution gaps. Use new output directories for each build. Only the preflight VSIX goes into the dependency analysis.

```powershell
$env:RUSTUP_HOME = (Resolve-Path "$w/rustup").Path
$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-gnu'
$toolBin = "$env:RUSTUP_HOME/toolchains/$env:RUSTUP_TOOLCHAIN/bin"
$env:PATH = "$toolBin;$env:PATH"
$env:CARGO_HOME = [IO.Path]::GetFullPath("$w/cargo-home")
$cargo = "$toolBin/cargo.exe"
$deps = "$w/runtime-deps"
$exe = "$w/native/release/xynapse.exe"
$notices = "$w/notices"
$preflight = "$w/preflight"
python -B "$r/runtime_deps.py" --cache "$w/crates" --output $deps --cargo $cargo
python -B "$r/test_runtime_deps.py" --output $deps
& "$r/build_runtime.ps1" -TargetDir "$w/native" -Offline -SourceConfig "$deps/vendored.toml" -VendorDir "$deps/vendor" -Cargo $cargo
python -B "$r/test_runtime_privacy.py"
python -B "$r/build_vsix.py" $baseVsix $preflight --runtime $exe --preflight
python -B "$r/notices/generate.py" --vsix "$preflight/$name" --work $notices
python -B "$r/build_vsix.py" $baseVsix $stage --runtime $exe `
    --runtime-notices "$deps/Runtime-ThirdParty.txt" `
    --assistant-notices "$notices/Assistant-ThirdParty.txt"
python -B "$r/notices/generate.py" --vsix $vsix --work $notices --verify-embedded
python -B "$r/build_portable.py" $baseZip $vsix $stage
python -B "$r/build_portable.py" --verify-only $baseZip $vsix $zip
Get-FileHash -Algorithm SHA256 -LiteralPath $exe,$vsix,$zip
```

The two VSIX files have the same name. The final package in `$stage` includes both generated third-party notices. Distribute only the verified final files. A rebuild can have a different hash because of archive timestamps, native tools and build metadata.

## Check the packaged hosts

Use trusted binaries and a disposable Windows desktop session. Point `$code` at a separate compatible desktop VS Code installation. The tests use synthetic workspaces, dedicated profiles and local test providers. They create temporary files and launch local programs. The test scripts do not install the candidate into the user’s editor.

```powershell
$code = "$w/vscode-1.108.2/Code.exe"
$qa = "$w/qa-" + [guid]::NewGuid().ToString('N').Substring(0,8)
python -B "$r/native_e2e.py" --vsix $vsix --scratch "$qa/native"
& "$r/test_host.ps1" -Code $code -Candidate $vsix -Scratch "$qa/host"
& "$r/test_portable.ps1" -Portable $zip -Candidate $vsix -Baseline $baseZip -Scratch "$qa/portable"
```

Keep the original ZIP unchanged. The extracted test instance contains disposable data. See the [native checks](native-README.md), [portable checks](README-PORTABLE.md), [root license](../../../../LICENSE) and [component notices](../../../../NOTICE).
