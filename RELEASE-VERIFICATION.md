# Xynapse IDE 1.108.0 verification

[Desktop release](https://github.com/jabrailkhalil/xynapse/releases/tag/v1.108.0) · [Checksums](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.0/SHA256SUMS.txt) · [Original report](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.0/RELEASE-VERIFICATION.md)

This report covers the September 2026 Windows x64 release. For later builds, see [Assistant 1.0.1](./docs/ASSISTANT-1.0.1.md) or the [1.1.4 preview QA report](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/QA-1.1.4.json).

## Environment

| Component | Version |
| --- | --- |
| Code - OSS | 1.108.0 |
| Electron | 39.8.10 |
| Node.js for Code - OSS | 22.21.1 |
| Node.js for Assistant | 20.19.0 |
| Bundled Assistant / BVC | 1.0.0 / 0.1.0 |

## Results

<!-- VERIFIED_RESULTS_START -->

| Check | Observed result | Date in 2026 |
| --- | --- | --- |
| Assistant core / Vitest | 1,655 passed, 16 skipped, 1 TODO | 16 Aug |
| Assistant core / Jest | 796 passed, 114 skipped | 16 Aug |
| Assistant GUI / Vitest | 417 passed | 16 Aug |
| Assistant extension / Vitest | 94 passed | 16 Aug |
| Code - OSS / Node | 6,175 passed, 120 pending | 16 Aug |
| Code - OSS / production Chromium | 13,697 passed, 106 pending | 16 Aug |
| Code - OSS / Firefox, additional run | 13,685 passed, 108 pending, **3 failed** | 16 Aug |
| Production TypeScript compilation | 4,727 files, 0 errors | 16 Aug |
| TypeScript, Monaco, API declarations, layers, class fields, tsec, ESLint, Stylelint, hygiene | 9 checks passed | 3 Sep |
| SQLite in the extracted VSIX | CREATE, INSERT and SELECT returned the expected result | 3 Sep |
| Native modules in the VSIX | Rust CLI, ONNX and LanceDB loaded | 3 Sep |
| Source and build script TypeScript | 0 errors after correcting empty extension list types | 5 Sep |
| Build scripts | 131 passed, including packaging the pinned VSIX | 5 Sep |
| Code - OSS ESLint | Exit code 0 | 5 Sep |
| Windows User Setup in a separate directory | Exit code 0 | 5 Sep |
| Installed application with isolated profile | 8 processes, 16 logs, no fatal, uncaught or extension host errors | 5 Sep |
| Uninstall | Exit code 0, application removed | 5 Sep |

The August figures come from saved test output. September checks covered changes to packaging, publisher metadata, build types and secret scanning. Only the affected checks were repeated.

All three Firefox failures concerned the order of localized names in `DefaultSettings`. The saved session had no completed WebKit result. The target runtime was Electron with Chromium on Windows x64.

## Release data handling

- The public portable archive starts with an empty `data/` directory. Local profiles, chat history, keys and `environment.env` stay out of the archive.
- Setup runs in a separate directory. Launch tests isolate `--user-data-dir`, `--extensions-dir` and `XYNAPSE_GLOBAL_DIR`.
- The [release scanner](./scripts/verify-release-secrets.py) checks source and extracted artifacts. It compares local keys in memory as UTF-8, UTF-16LE and Base64. Reports contain paths and match categories only.
- ZIP and VSIX files are checked after decompression. The installer is also checked after installation.
- Portable packaging retains native modules from the Electron build. SHA-256 comparisons cover installed and portable files against the desktop build.
- One known invalid PEM fixture in an SSL test has an exact SHA-256 exception. Changing it or matching a real local key still fails the check.
- Five scanner checks passed, covering a control value in three encodings, a safe template and a value inside a VSIX. The scan cannot rule out every possible secret format.

<!-- VERIFIED_RESULTS_END -->

## Scope

API checks cover the tested request and date. Provider availability can change. Research on Council and BVC describes its own sample. Only executable test results count toward the release checks. The [archived checklist](./TEST-REPORT-500.md) is excluded.

## Reproduce the checks

Use the [1.108.0 source](https://github.com/jabrailkhalil/xynapse/tree/v1.108.0) for this historical build. Start each block in the repository root. Consult the corresponding `package.json` when running checks on a different revision.

### Code - OSS and packaging

```powershell
# Node.js 22.21.1
Set-Location vscode
npm ci --legacy-peer-deps
npm run gulp compile-build-without-mangling
npm run compile-check-ts-native
npm run monaco-compile-check
npm run vscode-dts-compile-check
npm run valid-layers-check
npm run eslint
npm run hygiene
npm run test-node
npm run test-browser-no-install

Set-Location build
npm run typecheck
npm test
```

### Assistant

```powershell
# Node.js 20.19.0
Set-Location plugins/continue-main/core
npm run vitest
npm test
npx tsc --noEmit
npm run lint
npm run build

Set-Location ../gui
npm test
npx tsc --noEmit
npm run lint
npm run build

Set-Location ../extensions/vscode
npm test
npx tsc --noEmit
npm run lint
npm run esbuild
```

## Bundled Assistant

For the September 5 release, the Windows packager resolves the VSIX path in `vscode/build/xynapse-assistant.json` from the repository root. `XYNAPSE_ASSISTANT_VSIX` can override the path. The file must match the pinned SHA-256 digest. Missing or modified packages stop the build without falling back to the cache.

- [Original VSIX](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.0.0-bvc.0.1.0/xynapse-assistant-bvc-0.1.0-win32-x64.vsix)
- Local path at release time — `artifacts/bvc-0.1.0-20260905/xynapse-assistant-bvc-0.1.0-win32-x64.vsix`
- SHA-256 — `e3f4698ca2a6459e29e94e11b5d132eac8c835ef903574cf88d8427a6e831360`

The VSIX is distributed separately from Git. The standalone SDK tarball cannot replace it. The [current build instructions](./docs/BUILD.md) describe the newer pin on `master`.

The packager copies `extension/` byte for byte to `resources/app/extensions/xynapse-assistant` and excludes the copy from `.build/extensions`. Source map filtering, JSON minification and Windows metadata rewriting skip this payload, including native `.node` files. Both builds used the same extension version string, so the checks compared all 405 files and verified the active extension path.

The September 5 BVC integration report recorded 103 passing tests across 43 core tests, 59 provider, policy and integration tests, and one Jest test with 24 assertions. No new paid-model evaluation was included. Packaging checks repeated the type and build tests and compared the full VSIX to both the installed IDE and the extracted portable build.

## Published files

The [desktop release](https://github.com/jabrailkhalil/xynapse/releases/tag/v1.108.0) provides `XynapseSetup-x64-1.108.0.exe`, `Xynapse-portable-win32-x64-1.108.0.zip`, the manifest, verification report and `SHA256SUMS.txt`. The [Assistant release](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.0.0-bvc.0.1.0) supplies the standalone extension separately.

The Windows executables are unsigned. Authenticode reports `NotSigned`. The builder records the source commit in `resources/app/product.json`. The updater uses the filenames configured in `vscode/product.json`. Testing User Setup as an administrator did not verify GitHub updates.

Verification required downloading the published files again and comparing SHA-256 hashes against the corresponding release checksums. The September release checks covered eight assets across the two releases.
