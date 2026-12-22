# Xynapse guide

[Downloads](../README.md#download) · [Models](#models) · [Planning](#planning) · [Shortcuts](#shortcuts) · [Troubleshooting](#troubleshooting) · [Build](./BUILD.md)

## Install

Choose one package for Windows x64.

- **Already using VS Code?** Download the [Assistant 1.1.4 preview](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/xynapse-assistant-1.1.4-bvc.0.2.0-rc.2-win32-x64.vsix). Press `Ctrl+Shift+X`, open the **…** menu, choose **Install from VSIX…** and reload the window. The preview targets desktop VS Code 1.108 or later.
- **Trying the full workspace?** Extract [Xynapse Portable with Assistant 1.1.4](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/Xynapse-portable-win32-x64-1.108.0-assistant-1.1.4-bvc.0.2.0-rc.2.zip) to a new writable folder. Run `Xynapse.exe` beside the `data` directory.
- **Need the original desktop release?** The [IDE installer](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.0/XynapseSetup-x64-1.108.0.exe) and [original portable ZIP](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.0/Xynapse-portable-win32-x64-1.108.0.zip) include Assistant 1.0.0. The [1.0.1 extension](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.0.1-bvc.0.1.1/xynapse-assistant-1.0.1-win32-x64.vsix) is a separate update.

The Windows packages are unsigned. The desktop builds use [Electron 39, now out of support](https://releases.electronjs.org/release/v39.8.10). Use an updated editor with the VSIX for daily work. For checksums, choose the [preview](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/SHA256SUMS.txt), [desktop release](https://github.com/jabrailkhalil/xynapse/releases/download/v1.108.0/SHA256SUMS.txt) or [1.0.1 update](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.0.1-bvc.0.1.1/SHA256SUMS.txt).

## Models

Open a project, then open Xynapse Assistant. In **Models**, choose a provider and assign a **Chat** model. Select a separate **Edit** model if you prefer. Ask a small question about a selected function before enabling tools.

For Yandex Cloud, the preview can import models using an API key and a folder ID. Set `YANDEX_API_KEY` and `YANDEX_FOLDER_ID` in the environment that starts the editor. Restart the editor after changing them. In the model form, use the literal reference `$YANDEX_API_KEY` and supply your folder ID. Pasting a raw key can store it in plain text in your local profile.

<details>
<summary><strong>Configure a local profile with YAML</strong></summary>

The default local profile uses `~/.xynapse/config.yaml`. Portable and custom profiles can use a different directory. Start with the [bundled template](../vscode/extensions/xynapse-assistant/xynapse-config.yaml) or adapt this example to a model available in your account.

```yaml
name: Local Config
version: "1.0.0"
schema: v1
models:
  - name: YandexGPT
    provider: yandex_gpt
    model: yandexgpt-5-pro
    apiKey: "$YANDEX_API_KEY"
    roles: [chat, edit]
    defaultCompletionOptions:
      temperature: 0.3
      maxTokens: 8192
    requestOptions:
      extraBodyProperties:
        folderId: "$YANDEX_FOLDER_ID"
context:
  - provider: code
  - provider: docs
  - provider: diff
  - provider: terminal
  - provider: problems
  - provider: folder
  - provider: codebase
rules:
  - "Explain the proposed change and name the tests to run."
```

Provider identifiers include `yandex_gpt`, `openai`, `anthropic`, `openrouter`, `ollama` and `lmstudio`. Availability and tool support depend on your model and endpoint. Keep credentials outside version control.

| Role | Purpose |
| --- | --- |
| `chat` | Conversation, planning and agent requests |
| `edit` · `apply` | Rewrite selections and apply proposed code |
| `autocomplete` | Inline suggestions |
| `embed` · `rerank` | Find and rank relevant passages |
| `summarize` | Condense long conversations |

</details>

## Work with a project

Use **Chat** for questions or **Plan** for read-only inspection. **Edit** (called **Agent** in earlier builds) can change the project. **Full** allows unrestricted local actions. Check the selected mode and attached context before sending a request. External providers receive the submitted context and may charge for usage.

Type `@` in chat to see the context sources enabled in your profile. Use `@diff` to review changes, `@problems` to explain diagnostics and `@terminal` to investigate a command. For a narrow question, attach the relevant file or selection. For a broader search, enable indexing in settings and configure an embedding model for `@codebase`.

Use the settings menu to manage models, profiles, rules, tools, MCP servers, autocomplete and indexing. Type `/` to see commands for the active profile, including `/edit`, `/explain`, `/comment` and `/test` in the bundled template.

## Planning

The [1.1.4 planner](./BVC.md) lets you compare designs, edit a dependency map and transfer the plan into a draft. You can try the example without a key. The separate **BVC** and **Council** dialogs let you assign models to roles.

```text
/bvc easy Find the cause of the parser regression
/bvc medium Plan the authentication refactor
/bvc hard Compare two approaches to migrating the billing service
```

Council collects independent proposals and runs up to two rounds of critique before synthesis. With N roles, the easy, medium and hard settings allow N + 1, 2N + 1 and 3N + 1 calls respectively. BVC can direct critique toward disagreements and stop early. A call limit does not fix a provider bill.

In the 1.1.4 discussion workflow, **Chat**, **Plan** and **Lab** preview the result. **Edit** and **Full** can save `bvc-plan.md` or `council-plan.md` in the first workspace folder. Enabling **Save discussion** also records the corresponding `-discussion.md` file. Review the plan and run tests after implementation.

## Shortcuts

| Windows | Action |
| --- | --- |
| `Ctrl+L` | Focus chat with the current selection |
| `Ctrl+Shift+L` | Add the selection to the current chat |
| `Ctrl+I` | Edit a selection |
| `Ctrl+Shift+Enter` / `Ctrl+Shift+Backspace` | Accept / reject a diff |
| `Ctrl+Alt+Y` / `Ctrl+Alt+N` | Accept / reject the top change |
| `Ctrl+K Ctrl+A` | Toggle autocomplete |
| `Ctrl+Alt+Space` | Request a completion |
| `Ctrl+Shift+R` | Debug terminal output |
| `Ctrl+K Ctrl+M` | Open the assistant in a new window |

## Troubleshooting

| Symptom | First check |
| --- | --- |
| No models | Check the active profile, YAML indentation and environment variables. Run **Developer: Reload Window**. |
| No response | Check the provider endpoint and credentials. Inspect the extension host log in **Output**. |
| Planner missing | Check for Assistant 1.1.4 and enable the built-in BVC command in the active profile. |
| No inline suggestions | Assign an `autocomplete` model, enable suggestions and check `disableInFiles` patterns. |
| Indexing stalls | Check the embedding model and ignored files. Narrow the workspace or attach files directly. |

[Report a problem](https://github.com/jabrailkhalil/xynapse/issues) with the editor version, extension version and steps to reproduce it. Remove credentials, private code and personal paths from any logs.
