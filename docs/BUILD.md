# Build Xynapse for Windows

[Install a release](../README.md#download) · [Assistant source](../plugins/continue-main) · [Verification](../RELEASE-VERIFICATION.md)

## Choose the source

| Target | Source | Assistant |
| --- | --- | --- |
| Current desktop build | [master](https://github.com/jabrailkhalil/xynapse/tree/master) | 1.0.1, pinned by the packager |
| Original IDE 1.108.0 | [Release tag](https://github.com/jabrailkhalil/xynapse/tree/v1.108.0) | 1.0.0 |
| Planning preview | [Assistant 1.1.4 tag](https://github.com/jabrailkhalil/xynapse/tree/assistant-v1.1.4-bvc.0.2.0-rc.2) | 1.1.4, with [separate packaging instructions](https://github.com/jabrailkhalil/xynapse/tree/assistant-v1.1.4-bvc.0.2.0-rc.2/research/bvc-evaluation/pairwise/release) |

The commands below build the desktop source on `master`. The planner preview ships separately.

## Prerequisites

Use Windows x64, Git with Git LFS, Node.js 22.21.1, Python 3 and Visual Studio 2022 Build Tools with the C++ workload. The [native runner](../runtime) requires Rust only if you rebuild it. The original release used Rust 1.95.0.

## Prepare the extension

The [packaging manifest](../vscode/build/xynapse-assistant.json) specifies the version, file path and SHA-256 digest. Run these commands in PowerShell.

```powershell
git clone https://github.com/jabrailkhalil/xynapse.git
Set-Location xynapse
git lfs pull

$pin = Get-Content -Raw -LiteralPath 'vscode/build/xynapse-assistant.json' | ConvertFrom-Json
$tag = "assistant-v$($pin.extensionVersion)-bvc.$($pin.bvcVersion)"
$name = Split-Path -Leaf $pin.vsix
$folder = Split-Path -Parent $pin.vsix
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$url = "https://github.com/jabrailkhalil/xynapse/releases/download/$tag/$name"
Invoke-WebRequest -Uri $url -OutFile $pin.vsix -ErrorAction Stop
if ((Get-FileHash -LiteralPath $pin.vsix -Algorithm SHA256).Hash -ne $pin.sha256) {
    throw "The downloaded extension does not match the packaging manifest."
}
```

If you already have the exact VSIX, point `XYNAPSE_ASSISTANT_VSIX` to it before building. The checksum requirement still applies.

## Compile and package

```powershell
Set-Location vscode
npm ci --legacy-peer-deps
npm run gulp compile-build-without-mangling
npm run gulp vscode-win32-x64
```

The packager copies the verified VSIX payload to `resources/app/extensions/xynapse-assistant`. Missing or modified input stops the build. See the [extension checks](./ASSISTANT-1.0.1.md) for the scope of the published 1.0.1 tests.
