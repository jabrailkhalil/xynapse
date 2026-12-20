# Xynapse Assistant 1.1.4 · План BVC

[Руководство](BVC-Planning-RU.md) · [Интерактивная запись](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/BVC-demo-1.1.4.html) · [Скачать релиз](https://github.com/jabrailkhalil/xynapse/releases/tag/assistant-v1.1.4-bvc.0.2.0-rc.2) · [Измерения](../research/bvc-evaluation/pairwise/planning-benefit/README.md)

Откройте **Xynapse Core → Chats**. На стартовом экране нажмите **Спланировать задачу** или посмотрите **Как работает BVC**. В текущем чате планировщик открывается кнопкой **План BVC**. Отдельные диалоги BVC и Council продолжают работать.

![Стартовый экран, карта зависимостей и демонстрация голосования](media/xynapse-planner-1.1.4.png)

## Что изменилось

- На карте видны связи между этапами. Нажмите этап, чтобы изменить задачу, компонент, условия приёмки или зависимости. Карта поддерживает до 12 этапов и до четырёх вариантов одной архитектурной развилки.
- В карточке голосования видно, сколько сравнений понадобилось, как меняются возможные баллы и почему дальнейшие ответы уже не могут изменить выбор. При равном счёте решает порядок вариантов.
- По умолчанию доступны все сравнения с автостопом. Для четырёх вариантов максимум вырос с 8 до 12. Можно задать меньший предел. При недостатке голосов автор выбирает вариант вручную. Создание карты и запрошенные рецензии считаются отдельно.
- Во встроенном демо можно перейти от первого сравнения к финальному счёту и проверить пропущенные ответы. Два набора по 16 задач доступны без подключения модели.
- При смене модели или профиля устаревшее голосование сбрасывается. Рядом с рецензией остаётся имя модели, которая её подготовила. Если при пересборке модель предлагает другой вариант вместо вашего решения, исходный план остаётся доступен для проверки.
- После проверки план попадает в черновик. Отправка в чат остаётся отдельным действием. Для продолжения позже сохраните карту как JSON. [Пример карты с шестью этапами](Xynapse-streams.bvc.json).

Для Windows x64 доступны [расширение VSIX](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/xynapse-assistant-1.1.4-bvc.0.2.0-rc.2-win32-x64.vsix) и [самостоятельная сборка Xynapse](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/Xynapse-portable-win32-x64-1.108.0-assistant-1.1.4-bvc.0.2.0-rc.2.zip). Выберите один пакет. Это неподписанная предварительная версия. Для регулярной работы предпочтителен VSIX в обновляемом редакторе. Portable использует прежнюю оболочку 1.108.0 с [Electron 39.8.10, поддержка завершена](https://releases.electronjs.org/release/v39.8.10). Проверяйте portable на доверенных локальных проектах.

## Measurement and validation

The planner uses `@xynapse/bvc 0.2.0-rc.2` to choose between prepared approaches. A full vote compares each pair twice, reversing the order. The planner stops when every possible completion leads to the same winner under the fixed priority rule. If the limit or an unusable reply leaves the result open, the planner can abstain.

On 16 fixed design tasks, DeepSeek V4.1 Flash required 76 of 114 comparisons and 28,842 of 43,401 tokens. Local Qwen2.5-Coder 7B required 93 of 114 comparisons and 39,171 of 48,012 tokens. Both reproduced the full vote on all 16 tasks. The experiment collected all 228 responses, including the 59 used only for checking. The figures describe the voting stage on the same recorded responses. They do not predict development cost or the quality of the chosen design. See the [protocol](../research/bvc-evaluation/pairwise/planning-benefit/PROTOCOL.md) and [priority analysis](../research/bvc-evaluation/pairwise/planning-benefit/ORDER.md).

A separate smoke test routed the packaged webview to a local Qwen server through a test bridge. Given a streaming-provider brief, the model proposed five steps and three alternatives. One draft, a critic review, three of six possible comparisons and a revision used six requests. The test checked the chosen name and trade-off after revision, then verified the preview and transfer into a chat draft.

The checks covered type checking, 615 GUI tests, the bundled webview at 320, 480 and 640 pixels, first launch, a session without an open folder, a profile without the planning command and a nested replay over a draft. The standalone HTML was exercised offline in Chromium across six viewport widths and all 201 prefixes of the 32 recorded selections. The extension passed 22 checks on each of VS Code 1.108.2, VS Code 1.151.1 and Xynapse 1.108.0 on Windows x64. These isolated host runs used a local fixture server and covered activation and model routing. The native Save As dialog and arbitrary third-party providers were outside this test.

## Files and reproducibility

- [QA report](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/QA-1.1.4.json) and [SHA-256 sums](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/SHA256SUMS.txt)
- [Recorded votes, CSV and Python verifier](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/BVC-measurements-1.1.4.zip)
- [Packaging and host checks](../research/bvc-evaluation/pairwise/release/README.md) and [notice coverage](../research/bvc-evaluation/pairwise/release/notices/README.md)
- [Webview check](../research/bvc-evaluation/pairwise/release/webview/architecture.mjs). Run in a fresh directory with Playwright, Chromium and the extracted `extension/gui` folder. Its first two arguments are the directory containing `node_modules/playwright` and the GUI folder. Without a third argument it runs offline. A numeric third argument enables the test with an already running trusted llama-server on the loopback interface.

The portable build replaces the bundled Assistant and includes an additional Electron license. The separate extension uses the editor's runtime. Both include notices for the Assistant and native runner. The [notice inventory](../research/bvc-evaluation/pairwise/release/notices/README.md) records gaps in upstream license material, including five packages with MIT declarations only and two later license texts that accompany changed code. The notice review is incomplete.
