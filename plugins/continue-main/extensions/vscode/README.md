# Xynapse Assistant 1.1.4

This Windows preview includes @xynapse/bvc 0.2.0-rc.2, the rebuilt Continue
extension and a native Xynapse runner. It provides chat, editing,
autocomplete and multi-role planning for coding projects.

## План BVC

Нажмите **Как работает BVC** на стартовом экране. Без ключа и сети
можно пройти по шагам выбор архитектуры на записях 16 задач. В примере
с учётом расходов хватило 5 сравнений из 12. Кнопка **Проверить все 12**
покажет итог полного голосования. При равенстве выше вариант, который
автор поставил раньше.

Для своей задачи нажмите **Спланировать задачу** или **План BVC** под
полем чата. Постройте карту, проверьте зависимости и сравните варианты.
По умолчанию для четырёх вариантов доступны до 12 запросов на сравнение.
Лимит можно уменьшить. После проверки вставьте план в черновик чата.
Отправку контролируете вы.

[Руководство и условия измерения](https://github.com/jabrailkhalil/xynapse/blob/assistant-v1.1.4-bvc.0.2.0-rc.2/docs/BVC-Planning-RU.md)

## Architecture planner

Choose **План BVC** to map a task, inspect dependencies, edit options and
send a reviewed plan to the chat draft. The included replay lets you step
through 16 fixed examples without credentials. A comparison can stop as
soon as the remaining votes cannot change the outcome under the displayed
priority order. With four alternatives the default limit is now 12.
Drafting, reviews and implementation are separate from this limit.

## Chat commands

Attach relevant files or select code. Open the **BVC** dialog to choose
roles, models and a call limit. The built-in commands also work from chat.

~~~text
/bvc easy Fix the parser regression
/bvc medium Plan the configuration refactor
/bvc hard Compare migration approaches across services
/bvc --first-valid Preserve zero when applying defaults
/bvc --pairwise Compare parser repairs and retain the winning draft
/council Ask the team to propose a migration plan
~~~

| Mode | Result | Default maximum with four roles |
| --- | --- | --- |
| BVC | Independent decisions, optional critique, final synthesis | 5, 9 or 13 model calls |
| First eligible | The first complete draft passing the structure check | 4 |
| Pairwise | A frozen draft guaranteed to win the fixed comparison table | 16 |
| Council | A discussion followed by a final synthesis | Depends on the selected rounds |

First eligible can finish after a single proposal. Pairwise is useful if
preserving the full pairwise council's decision matters. For two to four
roles it combines exact duplicates, drops incomplete drafts and uses the
first selected model to compare the remaining proposals in both display
orders. The winner needs a proof against every possible completion of the
unseen votes. Failed votes remain unknown. A tied score favors earlier
proposals. If the budget or missing answers prevent a decision, the run
can finish without a plan. The BVC default stays unchanged.

Two options in the Lab are off by default.

- **Known limit** reserves comparison slots once after admission. On the
  same vote table with the same feasibility checks, it certifies every
  winner the reference greedy rule certifies and uses no more slots.
  Choose the limit before starting. The claim concerns logical attempts,
  including failed ones. Token and execution costs can differ.
- **Fix shifted plan headings** handles a complete proposal whose title
  and six section headings are all exactly one Markdown level too deep.
  A correction is noted. Saved discussions include original responses.
  Truncated or unconfirmed model responses remain excluded.

The optional **Guarded order** limits full-budget comparison count to that
of the specified greedy baseline on each fixed vote table, including model
failures. With a smaller limit it preserves each result reachable by that
baseline. Earlier exits can then differ in cost. The prompt-size option
uses character lengths as a proxy for cost. The coverage option uses an
explicit design prior to target certification under a short budget.

Chat and Plan show a temporary preview. Edit and Full can save a confirmed
plan and optional discussion under the workspace root. Existing names such
as `bvc-plan.md` are skipped. The Lab opens a preview in every mode.
Planning calls have no tools. The selected code or plan still needs a review
and executable tests. Selection is recorded as verification not run.

## Native runner and adapters

The host resolves the selected model and endpoint. Credential values stay
on the host when it provides model choices to the panel. Keep credentials
in your private configuration or secret references. Configure each
provider explicitly. For Yandex Cloud use the configured folder and model
URI, and keep the API key out of prompts and project files.

The runner preserves required provider-specific reasoning across tool
turns, validates complete groups of parallel calls before execution and
surfaces incomplete output. Streaming clients support fragmented UTF-8,
different SSE line endings, terminal metadata and cancellation. The Lab
uses the actual BVC and Council paths. Verify remains a single-model check.

Selected runtime code derives from the independent
[Claw Code project](https://github.com/ultraworkers/claw-code). The release
retains upstream license notices.

## Supported hosts

This preview targets Windows x64 desktop hosts with VS Code API 1.108 or newer. Xynapse and Microsoft VS Code are the validation targets. Other VS Code-derived editors require individual qualification. The archive is not a JetBrains plugin or a browser extension. Remote workspaces and other operating systems are not yet qualified.

The BVC package is independent of these host restrictions and can be integrated through a model adapter. No model-independent superiority over single-model planning is claimed.

## Installation

The Windows preview is distributed as a VSIX. In the editor's Extensions view, choose **Install from VSIX**, select the archive, then reload the window. Configure your model provider and credentials in the assistant settings before sending a task.

API keys must stay in local configuration or local secret references. Error diagnostics omit request bodies, credentials, and raw provider errors. The native runner uses the active resolved model configuration.

The extension is free and open source. Model-provider charges depend on the provider you configure. The BVC call counter does not cap provider retries or monetary cost.

## Integrate the core in another project

The `@xynapse/bvc` package has no runtime dependencies on this extension, VS Code, Continue, or a model SDK. A host supplies a small streaming adapter and retains control over credentials, model choice, tools, and saving files.

See the [SDK guide](https://github.com/jabrailkhalil/xynapse/blob/assistant-v1.1.4-bvc.0.2.0-rc.2/plugins/continue-main/packages/bvc/README.md) for the adapter contract and integration example.

## Source and attribution

Developed as part of [Xynapse](https://github.com/jabrailkhalil/xynapse) by Dzhabrail Khalilov.

Xynapse Assistant is based on [Continue](https://github.com/continuedev/continue). The upstream copyright and license notices are retained. Distributed under [Apache-2.0](https://github.com/jabrailkhalil/xynapse/blob/a4f676117c0dbd76c6b0f2951837f58ba44e6360/plugins/continue-main/extensions/vscode/LICENSE.txt).
