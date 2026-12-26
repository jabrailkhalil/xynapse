# Xynapse IDE 1.108.1 verification

26 December 2026 · Windows x64 · [Release](https://github.com/jabrailkhalil/xynapse/releases/tag/v1.108.1) · [Results](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.1/QA-1.108.1.json) · [Checksums](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.1/SHA256SUMS.txt)

## What ships

The user installer and portable ZIP include Assistant 1.1.5, BVC 0.2.0 and Electron 45.8.2. Both packages use the same [desktop source](https://github.com/jabrailkhalil/xynapse/tree/8329d7062ce25d22c50428379b0b64c10cfb4098). The release tag also contains the verification report, screenshots and test scripts.

| Check | Result |
| --- | --- |
| New user installation | Installed, launched, edited a file and ran a command in the terminal |
| Upgrade from 1.108.0 | Upgraded in place and opened an isolated older profile without rewriting its empty model list |
| Portable ZIP | Extracted to a new folder and launched with a fresh `data/` directory |
| Empty window | Opened Assistant and replayed the offline example without opening a folder |
| Package contents | Verified all 4,208 application files in each distribution, accounting for the installer’s `target` setting |
| Built-in Assistant | All 413 files match the standalone VSIX byte for byte |

## In the editor

The [desktop checks](./scripts/test-desktop.ps1) use temporary profiles with no model credentials. Each project run checks the start page, extension activation, file editing, terminal output, three themes, offline voting, plan editing and handoff to an unsent chat draft. It also checks the main, renderer and extension host logs for errors.

The three project runs passed 14 checks apiece. The empty window passed seven. The separate webview tests covered 13 scenarios, including light, dark and both high-contrast variants at panel widths from 280 to 640 CSS pixels. The planner uses Russian labels. [See the interface](./docs/BVC.md#in-the-editor).

## Automated checks

| Suite | Result |
| --- | ---: |
| Desktop build tools | 131 passed |
| Assistant, BVC and provider packages | 4,495 passed, 131 skipped, 1 pending |
| Native runner with a local provider fixture | 53 passed |
| Bundled extension in the installed IDE with a local provider fixture | 22 passed |

The connector audit also passed for the bundled extension. The [machine-readable report](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.1/QA-1.108.1.json) breaks down these counts, including the 116 BVC tests and 616 webview tests. The native runner binary is unchanged from Assistant 1.1.4.

## Scope

The Windows packages are unsigned. The upgrade test used User Setup directly. Background updates, system-wide installation, other operating systems and live cloud billing were outside this test run. Model comparisons can end without a winner when the budget runs out. The [published planning measurements](./docs/BVC.md#results) describe an earlier recorded study.

[Build instructions](./docs/BUILD.md) · [Assistant packaging](./research/bvc-evaluation/pairwise/release) · [September 1.108.0 report](https://github.com/jabrailkhalil/xynapse/blob/7b59dad2512b3c1e34143cd857dfb295284192e0/RELEASE-VERIFICATION.md)
