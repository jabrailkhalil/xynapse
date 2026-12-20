<div align="center">

<img src="./Pics/logo.png" alt="Xynapse" width="104">

# Xynapse

A Windows code editor with an integrated terminal, Git and Xynapse Assistant.

[Download Assistant 1.1.4](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.1.4-bvc.0.2.0-rc.2) · [Release notes](./docs/ASSISTANT-1.1.4.md) · [Русский](./README.ru.md)

</div>

## Try a decision before connecting a model

[Download the interactive HTML demo](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/BVC-demo-1.1.4.html) and open it in a browser, or choose **Как работает BVC** on the Assistant welcome screen. Pick one of 16 design tasks and step through the recorded comparisons. You can see which option leads, how many votes remain and when the choice becomes final. The replay runs locally and needs no API key.

Four ways to record model costs give six pairs to compare in both directions. In the opening example, the fifth response determines the winner. Reveal all twelve to check. Across 16 fixed briefs, BVC needed 76 of 114 comparisons with DeepSeek V4.1 Flash and 93 of 114 with Qwen2.5-Coder 7B. Each matched its own full vote on every brief. We collected all the responses for validation. This measures selection among prepared proposals, without grading the design or implementation.

![Xynapse planning screen, dependencies and replay of the selection](./docs/media/xynapse-planner-1.1.4.png)

[Example tasks and recorded votes](./research/bvc-evaluation/pairwise/planning-benefit/README.md) · [How selection works](./plugins/continue-main/packages/bvc/RESEARCH.md)

## Install on Windows x64

The [1.1.4 preview release](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.1.4-bvc.0.2.0-rc.2) includes Assistant **1.1.4** and BVC **0.2.0-rc.2**. Choose the package that fits your editor.

| Package | How to start |
| --- | --- |
| Portable Xynapse IDE | Extract the ZIP into a new directory and run `Xynapse.exe`. The portable package combines the Xynapse 1.108.0 editor with the updated Assistant. |
| Xynapse Assistant VSIX | In a compatible desktop VS Code 1.108+ host, open **Extensions → Install from VSIX…**, select the file and reload the window. |

Compare the archive's SHA-256 with the value in the release before opening it. The Windows preview is unsigned. We recommend installing the VSIX in an updated editor. The portable shell still uses [Electron 39, now out of support](https://releases.electronjs.org/release/v39.8.10). The [original IDE 1.108.0 release](https://github.com/jabrailkhalil/xynapse/releases/tag/v1.108.0) is a separate download with an earlier Assistant.

## Plan a change

Open a project folder and select **Спланировать задачу**. Describe the goal and compare possible approaches. The map shows how steps depend on each other. Review the steps, choose the approach and approve the plan before transferring it to chat. You can open the [sample map](./docs/Xynapse-streams.bvc.json) to explore the format.

For new model-generated plans, configure a provider in Assistant. Check the task and selected context before sending them. You can also ask for a plan directly in chat.

```text
/bvc --first-valid Preserve zero when reading a timeout setting
/bvc --pairwise Compare ways to cancel a streaming request
/bvc medium Plan a change to the configuration parser
```

The first command stops at the first complete, well-formed proposal. Pairwise selection compares eligible proposals and can return no choice if the budget runs out. The council command gathers role-specific analyses and produces a synthesis. Review the result and test the implementation separately.

[Planner walkthrough in Russian](./docs/BVC-Planning-RU.md) · [Assistant guide](./plugins/continue-main/extensions/vscode/README.md) · [Standalone BVC SDK](./plugins/continue-main/packages/bvc/README.md)

## Build and attribution

The [Windows packaging guide](./research/bvc-evaluation/pairwise/release/README.md) describes the pinned inputs, build commands, verification and isolated host checks. The [project website](https://code.clickn.dev/en/) has more examples. When [reporting an issue](https://github.com/jabrailkhalil/xynapse/issues), include your editor and Assistant versions and remove credentials and private paths from any logs.

Xynapse-specific code is distributed under the [MIT license](./LICENSE). Code - OSS, the Continue-based Assistant, BVC and the native runtime retain their own licenses. See [NOTICE](./NOTICE) and the [dependency inventory](./research/bvc-evaluation/pairwise/release/notices/README.md).
