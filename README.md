<p align="center">
  <img src="./docs/media/xynapse.svg" width="100%" alt="Xynapse">
</p>

<p align="center">
  <strong>An AI coding workspace for Windows.</strong><br>
  Plan a change, edit the code and review the diff.
</p>

<p align="center">
  <a href="https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.1/XynapseSetup-x64-1.108.1.exe"><strong>Download for Windows</strong></a> &nbsp;·&nbsp;
  <a href="https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.1/Xynapse-portable-win32-x64-1.108.1.zip">Portable ZIP</a> &nbsp;·&nbsp;
  <a href="./docs/BVC.md">BVC planning</a> &nbsp;·&nbsp;
  <a href="./docs/README.md">Guide</a>
</p>

## Download

**Xynapse IDE 1.108.1** includes Assistant 1.1.5 and BVC 0.2.0. Open a project folder to start planning without an account or API key.

| Windows x64 | Package |
| :--- | :--- |
| Install or update Xynapse | [User installer](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.1/XynapseSetup-x64-1.108.1.exe) |
| Run from a writable folder | [Portable ZIP](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.1/Xynapse-portable-win32-x64-1.108.1.zip) |
| Add Assistant to VS Code | [Standalone VSIX](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.1/xynapse-assistant-1.1.5-win32-x64.vsix) |

Windows builds are unsigned. [Release notes](https://github.com/jabrailkhalil/xynapse/releases/tag/v1.108.1) · [SHA-256 checksums](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.1/SHA256SUMS.txt) · [Test report](./RELEASE-VERIFICATION.md)

## Plan your first change

1. **Open a folder.** In the Assistant panel, choose **Спланировать задачу** (Plan a task).
2. **Sketch a solution.** Add steps, connect dependencies and define a check for each step. Compare approaches manually or [connect a model](./docs/README.md#models).
3. **Review the plan.** Insert the approved version into a chat draft. It stays there until you send it.

For a worked example, open **Как работает BVC** (How BVC works). The demo compares four ways to count API usage without charging for the same event twice. In this example, **5 of 12 comparisons** settled the result. The remaining seven could no longer change the winner.

[Walk through the five votes](./docs/BVC.md) · [Explore all 16 cases](./docs/BVC.md#results)

---

[Build from source](./docs/BUILD.md) · [Changelog](./CHANGELOG.md) · [Report an issue](https://github.com/jabrailkhalil/xynapse/issues) · [License](./LICENSE) · [Notices](./NOTICE)

Built by [Dzhabrail Khalilov](https://github.com/jabrailkhalil) with [Code - OSS](./vscode), [Continue](./plugins/continue-main) and [Claw Code](./runtime).
