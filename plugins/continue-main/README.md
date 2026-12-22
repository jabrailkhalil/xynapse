# Xynapse Assistant

[Install](../../README.md#download) · [Configure models](../../docs/README.md#models) · [Plan with BVC](../../docs/BVC.md)

This directory contains the Xynapse fork of [Continue](https://github.com/continuedev/continue). The desktop extension connects the editor to the chat interface, model providers and the native coding runtime.

## Source

| Directory | Responsibility |
| --- | --- |
| [extensions/vscode](./extensions/vscode) | Extension host, editor commands and VSIX packaging |
| [gui](./gui) | React chat interface and planning controls |
| [core](./core) | Model adapters, context, indexing and tools |
| [packages/bvc](./packages/bvc) | Planning SDK and model adapter contract |
| [runtime](../../runtime) | Native coding runner based on Claw Code |

The [desktop build](../../docs/BUILD.md) on `master` pins Assistant 1.0.1. For the 1.1.4 preview, see the [tagged source](https://github.com/jabrailkhalil/xynapse/tree/assistant-v1.1.4-bvc.0.2.0-rc.2/plugins/continue-main) and [release notes](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.1.4-bvc.0.2.0-rc.2).

## License

The assistant retains Continue’s [Apache 2.0 license](./LICENSE). See the [project notices](../../NOTICE) for the other components.
