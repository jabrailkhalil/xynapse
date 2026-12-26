# Windows portable release check

## Electron license for Assistant 1.1.4

The pinned Xynapse 1.108.0 shell identifies Electron 39.8.10 in
`resources/app/package.json` and embeds `Electron/39.8.10` and Chromium
`142.0.7444.265` in `Xynapse.exe`. The [upstream release](https://releases.electronjs.org/release/v39.8.10)
lists that Chromium version and marks Electron 39.x as end of support.
The original shell retains the Chromium credits and Code OSS licenses.
For Assistant 1.1.4 the packager additionally writes
`resources/app/LICENSE.electron.txt` alongside the application's
`LICENSE.txt`. It keeps all 3,819 original shell entries outside the
Assistant unchanged. Assistant 1.1.2 and 1.1.3 retain their original file sets.

The [vendored file](notices/LICENSE.electron.txt) contains 1,096 bytes.
Its SHA-256 is `5154e165bd6c2cc0cfbcd8916498c7abab0497923bafcd5cb07673fe8480087d`.
On 2026-12-20 the [tagged license](https://raw.githubusercontent.com/electron/electron/v39.8.10/LICENSE)
matched [the file at commit d7c42eb](https://raw.githubusercontent.com/electron/electron/d7c42ebd5cd501a0e6d9f009e232369832f92d69/LICENSE)
and `package/LICENSE` in the [Electron 39.8.10 npm tarball](https://registry.npmjs.org/electron/-/electron-39.8.10.tgz).
The tag object is `0929f2ec036330de0425b19ccf11eb23d253ec45`. The tarball
matched [the npm integrity record](https://registry.npmjs.org/electron/39.8.10)
`sha512-zbYtGPYUI7PzqLAzkk21Rk6j67WN0hxn0Mq/njErZo1d0HSf33is4f8ICI5fMLy5vYe0JtCtM5sYunNOaochSQ==`.

Both build and `--verify-only` check the source digest and compare the
complete ZIP entry, permissions and timestamp. Use `--electron-license PATH`
to check an external release copy against the same pin. Copy
`notices/LICENSE.electron.txt` verbatim when distributing it separately.

## Reproduce the earlier Assistant 1.1.2 check

Use Python 3.11+ and PowerShell 7.4+ on Windows x64. Start at the repository root with the published portable ZIP and the trusted local candidate produced by `build_vsix.py`. The commands leave the shipping archive separate from the disposable test profile.

```powershell
$release = 'research/bvc-evaluation/pairwise/release'
$lab = 'tmp/bvc-lab'
$baseline = "$lab/Xynapse-portable-win32-x64-1.108.0.zip"
$candidate = "$lab/release/xynapse-assistant-1.1.2-bvc.0.2.0-rc.2-win32-x64.vsix"
$scratch = "$lab/portable-dev"
$portable = "$scratch/Xynapse-portable-win32-x64-1.108.0-assistant-1.1.2-bvc.0.2.0-rc.2.zip"
python -B "$release/build_portable.py" $baseline $candidate $scratch
if ($LASTEXITCODE -ne 0) { throw 'Packaging failed' }
& "$release/test_portable.ps1" -Baseline $baseline -Portable $portable -Candidate $candidate -Scratch $scratch
```

The packager requires SHA-256 `9823e7156ed6a10e000b9e7b972bee596fbf7f52e9d79a6cb630d7667b2200d3` for the published shell. It replaces the entire `resources/app/extensions/xynapse-assistant/` tree with the VSIX `extension/` tree. It checks every uncompressed file against its source, preserves timestamps and file attributes, verifies the product checksums, and requires an empty `data/` directory. ZIP compression and entry ordering can differ from the original archive. To verify an existing archive without starting the application, run the following command.

```powershell
python -B "$release/build_portable.py" --verify-only $baseline $candidate $portable
```

The test verifies the archive again before extraction. It runs the packaged executable in a new `p-*/app/` directory through the unchanged `test_host.ps1` launcher. The only development extension is a generated probe. The probe checks the application root, the portable profile location, and the Assistant installation path before calling the shared `host.cjs` fixture with its loopback model. The first extension scan must find one valid built-in Assistant and no user extensions.

Inspect `p-*/portable.json` for the paths and cache verdict and `p-*/host-*/test.json` for the fixture steps and request counts. The extracted copy contains a generated profile and logs. Distribute only the verified ZIP. Rebuild and rerun after replacing the candidate, even if its version and filename stay the same.
