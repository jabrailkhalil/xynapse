# Build Xynapse for Windows

[Install a release](../README.md#download) · [Assistant source](../plugins/continue-main) · [Verification](../RELEASE-VERIFICATION.md)

## Requirements

Build on Windows x64 with PowerShell 7.4+, Git LFS, Node.js 22.21.1, Python 3 and Visual Studio 2022 Build Tools with the C++ workload, Spectre-mitigated libraries and the Windows SDK. The desktop build targets Electron 45.8.2.

## Prepare the extension

The [packaging manifest](../vscode/build/xynapse-assistant.json) specifies the version, file path and SHA-256 digest. Run these commands in PowerShell.

```powershell
git clone https://github.com/jabrailkhalil/xynapse.git
Set-Location xynapse
git switch --detach v1.108.1
git lfs pull

$pin = Get-Content -Raw -LiteralPath 'vscode/build/xynapse-assistant.json' | ConvertFrom-Json
$tag = "v1.108.1"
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
npm run gulp vscode-win32-x64
npm run gulp vscode-win32-x64-inno-updater
npm run gulp vscode-win32-x64-user-setup
```

The packager copies the verified VSIX payload to `resources/app/extensions/xynapse-assistant`. Missing or modified input stops the build.

The output directory is `VSCode-win32-x64` at the repository root. The user installer is `vscode/.build/win32-x64/user-setup/VSCodeSetup.exe`. For a portable ZIP, add an empty `data/` directory to the archive alongside `Xynapse.exe`. Keep that directory out of the installer.

## Verify the build

From the repository root, point the [desktop smoke test](../scripts/test-desktop.ps1) at a fresh installation or portable extraction. Pass an installed Playwright module directory with `-Playwright`. Add `-LegacyProfile` for the older empty YAML configuration, `-NoFolder` to check the empty window or `-UseSystemGraphics` to use the normal graphics configuration.

```powershell
./scripts/test-desktop.ps1 -Code $exe -Playwright $playwright -Version 1.108.1 -AssistantVersion 1.1.5
```

See the [Assistant build and host tests](../research/bvc-evaluation/pairwise/release) for the VSIX, SDK and local provider checks.
