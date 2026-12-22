<p align="center">
  <img src="./docs/media/xynapse.svg" width="100%" alt="Xynapse">
</p>

<p align="center">
  <strong>An AI coding workspace for Windows.</strong><br>
  Plan changes, edit code and review the diff.
</p>

<p align="center">
  <a href="https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/xynapse-assistant-1.1.4-bvc.0.2.0-rc.2-win32-x64.vsix"><strong>Get the VSIX</strong></a> &nbsp;·&nbsp;
  <a href="#download">Get the IDE</a> &nbsp;·&nbsp;
  <a href="./docs/BVC.md">BVC</a> &nbsp;·&nbsp;
  <a href="https://code.clickn.dev/en/">Website</a>
</p>

## Download

| Windows x64 | Package |
| :--- | :--- |
| **Assistant 1.1.4** for VS Code · Preview | [VSIX](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/xynapse-assistant-1.1.4-bvc.0.2.0-rc.2-win32-x64.vsix) |
| **Xynapse Portable** with Assistant 1.1.4 · Preview | [ZIP](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/Xynapse-portable-win32-x64-1.108.0-assistant-1.1.4-bvc.0.2.0-rc.2.zip) |
| **Xynapse IDE 1.108.0** with Assistant 1.0.0 | [Installer](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.0/XynapseSetup-x64-1.108.0.exe) · [ZIP](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.0/Xynapse-portable-win32-x64-1.108.0.zip) |

For daily use, install the VSIX in an updated editor. Both IDE packages use [Electron 39, now out of support](https://releases.electronjs.org/release/v39.8.10). Windows builds are unsigned. [Release notes and checksums](https://github.com/jabrailkhalil/xynapse/releases)

## Quick start

1. **Install.** In VS Code, run **Extensions: Install from VSIX…** and reload. For the portable IDE, extract the ZIP into a new folder and run `Xynapse.exe`.
2. **Connect.** Open a project and [configure a model](./docs/README.md#models) in Xynapse Assistant.
3. **Try it.** Select code, press <kbd>Ctrl</kbd> + <kbd>L</kbd> and ask how it works. Press <kbd>Ctrl</kbd> + <kbd>I</kbd> to edit a selection.

## Plan before you edit

How should an app track API costs if a provider sends the same usage event twice?

The [BVC planner in Assistant 1.1.4](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.1.4-bvc.0.2.0-rc.2) lets you compare approaches, inspect dependencies and add a plan to your chat draft. In this example, **5 of 12 comparisons** were enough to pick an event log with unique IDs. The remaining seven votes could no longer change the result.

[Walk through the five votes](./docs/BVC.md) · [All 16 cases](./docs/BVC.md#results)

---

[Guide](./docs/README.md) · [Build from source](./docs/BUILD.md) · [Changelog](./CHANGELOG.md) · [Report an issue](https://github.com/jabrailkhalil/xynapse/issues) · [License](./LICENSE) · [Notices](./NOTICE)

Built by [Dzhabrail Khalilov](https://github.com/jabrailkhalil) with [Code - OSS](./vscode), [Continue](./plugins/continue-main) and [Claw Code](./runtime).
