# Windows x64, PowerShell 7. Build from the repository root.
# Supply -SourceConfig for a local, checksummed Cargo vendor directory.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$TargetDir,
    [string]$SourceConfig,
    [string]$VendorDir,
    [string]$Cargo = 'cargo.exe',
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$arguments = @()
if ($SourceConfig) {
    $arguments += @('--config', (Resolve-Path -LiteralPath $SourceConfig).Path)
}
if ($Offline) { $arguments += '--offline' }
$arguments += @('build','--release','--locked','--manifest-path','runtime/Cargo.toml',
    '--target-dir', $TargetDir, '--bin', 'xynapse')
$previous = $env:CARGO_ENCODED_RUSTFLAGS
$previousStrip = $env:CARGO_PROFILE_RELEASE_STRIP
$previousEpoch = $env:SOURCE_DATE_EPOCH
try {
    # MinGW's import-library symbols can include a mangled absolute target path.
    # Rust source prefix remapping alone cannot remove those COFF strings.
    $env:CARGO_PROFILE_RELEASE_STRIP = 'symbols'
    $env:SOURCE_DATE_EPOCH = '1797740951'
    # Use unit separators so build paths containing spaces remain single arguments.
    $flags = @()
    # rustc applies the last matching prefix. Put nested vendor paths last.
    $paths = @($HOME, $root, $env:CARGO_HOME, $env:RUSTUP_HOME)
    if ($VendorDir) { $paths += (Resolve-Path -LiteralPath $VendorDir).Path }
    foreach ($directory in $paths) {
        if (-not $directory) { continue }
        $dest = if ($directory -eq $root) {
            '/xynapse'
        } elseif ($VendorDir -and $directory -eq $paths[-1]) {
            '/vendor'
        } else {
            '/build'
        }
        $flags += "--remap-path-prefix=$directory=$dest"
        $flags += "--remap-path-prefix=$($directory.Replace('\','/'))=$dest"
    }
    $env:CARGO_ENCODED_RUSTFLAGS = $flags -join [char]31
    & $Cargo @arguments
    if ($LASTEXITCODE) { throw "Cargo failed ($LASTEXITCODE)" }
    $binary = Join-Path $TargetDir 'release/xynapse.exe'
    Get-FileHash -Algorithm SHA256 -LiteralPath $binary
} finally {
    $env:CARGO_ENCODED_RUSTFLAGS = $previous
    $env:CARGO_PROFILE_RELEASE_STRIP = $previousStrip
    $env:SOURCE_DATE_EPOCH = $previousEpoch
}
