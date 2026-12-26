# BVC planning

[Get Xynapse IDE 1.108.1](../README.md#download) · [Try it in the editor](#in-the-editor) · [Results](#results) · [Download the data](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/BVC-measurements-1.1.4.zip)

## Can we stop after five votes?

A model provider sometimes sends the same usage event twice. How should the editor track costs without counting a request twice?

| Option | Design | Trade-off |
| --- | --- | --- |
| A | One row per attempt | Easy to audit, but the row needs an update when the stream ends. |
| B | Event log with unique IDs | Deduplicates repeated events. The report must group events by attempt. |
| C | Counter per model | Small footprint, but individual attempts are hard to reconstruct. |
| D | Snapshot at session end | Easy to export, but a crash can leave a session incomplete. |

For a full vote, a model sees each of the six pairs in both orders. That makes **12 comparisons**. A win earns two points and a tie earns one point per option. If the final scores are equal, the earlier option in the list wins.

BVC keeps track of which options could still win. Here are the first five replies from both recorded runs.

| Vote | Shown in order | Pick | B’s score |
| ---: | --- | :---: | ---: |
| 1 | A then B | B | 2 |
| 2 | B then C | B | 4 |
| 3 | B then D | B | 6 |
| 4 | B then A | B | 8 |
| 5 | C then B | B | **10** |

**Could D still win?** D has five comparisons left. Even five wins would only tie B at 10, and B has priority. A and C can reach at most 8 each. We can skip the last seven comparisons.

<details>
<summary><strong>Reveal the full vote</strong></summary>

We asked the remaining questions to check the prediction. Both models gave B another two points against D, for a final score of 12. The two models disagreed on several other comparisons.

| Final score | A | B | C | D |
| --- | ---: | ---: | ---: | ---: |
| DeepSeek | 8 | 12 | 2 | 2 |
| Qwen | 4 | 12 | 4 | 4 |

A practical test for design B is to deliver the same event twice and assert that the exported total changes only once. A missing token count should remain unknown, distinct from zero.

</details>

## In the editor

<p align="center">
  <img src="./media/bvc-welcome.png" width="32%" alt="Xynapse Assistant with manual planning and the offline BVC demo">
  &nbsp;&nbsp;
  <img src="./media/bvc-plan.png" width="32%" alt="A BVC plan showing steps, dependencies and acceptance checks">
</p>

1. Open a folder in Xynapse IDE 1.108.1. In Assistant, choose **Спланировать задачу** (Plan a task) or the planner button in the chat toolbar. The planning interface uses Russian labels.
2. Start with the built-in example. Open a step, inspect its dependencies and edit its acceptance check. The example runs without a model.
3. For a live task, describe the goal and constraints. The planner uses the text you provide. Include any relevant project details and leave out secrets.
4. Choose an approach yourself or ask the current chat model to compare options. If the budget runs out before a winner is certain, choose manually or allow more comparisons.
5. Review the plan. Copy it, save the map as JSON or insert the plan into the chat draft. You decide when to send it.

Creating or editing a map manually uses no model requests. Generating or rebuilding a map with a model takes one request. Each review role adds one. Comparing two, three or four options takes up to 2, 6 or 12 requests respectively. You can set a lower limit. Your provider determines the price.

## Results

These measurements come from the archived Assistant 1.1.4 study. They cover the voting procedure in the recorded examples. They do not measure total development time in IDE 1.108.1.

We chose the cost example after the experiment to illustrate early stopping. The table covers **all 16 design tasks** in the original order. Each model served as its own baseline.

| Model | BVC / full vote | Fewer calls | Tokens used / full vote | Same winner |
| --- | ---: | ---: | ---: | ---: |
| DeepSeek V4.1 Flash | 76 / 114 | 33.3% | 28,842 / 43,401 | 16 / 16 |
| Qwen2.5-Coder 7B | 93 / 114 | 18.4% | 39,171 / 48,012 | 16 / 16 |

We collected 228 replies, including 59 used only to check the results. The counts measure voting on prepared options. They exclude drafting, review, implementation and provider fees. Agreement with a full vote says nothing about whether the winning design is correct. Changing the option order can change a tied result.

<details>
<summary><strong>Compare calls across all 16 tasks</strong></summary>

| Task | Full vote | DeepSeek | Qwen |
| --- | ---: | ---: | ---: |
| Cancel a streaming reply | 2 | 2 | 1 |
| Update a symbol index | 6 | 6 | 5 |
| Recover a chat after a crash | 12 | 7 | 12 |
| Choose a folder for a plan | 6 | 3 | 5 |
| Fit context into a small model | 6 | 5 | 6 |
| Preview a large diff | 2 | 1 | 1 |
| Read API docs offline | 12 | 12 | 12 |
| Move model profiles between machines | 6 | 5 | 5 |
| Share a daily limit across windows | 12 | 5 | 12 |
| Rename a symbol from chat | 6 | 3 | 5 |
| Queue tasks on a local model | 6 | 3 | 6 |
| Switch to a high-contrast theme | 2 | 2 | 1 |
| Trace diagnostics to their source | 6 | 3 | 5 |
| Transfer a plan to the CLI | 12 | 9 | 7 |
| Switch models mid-conversation | 6 | 5 | 5 |
| Track API costs | 12 | 5 | 5 |
| **Total** | **114** | **76** | **93** |

</details>

[Study design](https://github.com/jabrailkhalil/xynapse/blob/assistant-v1.1.4-bvc.0.2.0-rc.2/research/bvc-evaluation/pairwise/planning-benefit/PROTOCOL.md) · [Effect of option order](https://github.com/jabrailkhalil/xynapse/blob/assistant-v1.1.4-bvc.0.2.0-rc.2/research/bvc-evaluation/pairwise/planning-benefit/ORDER.md) · [CSV and Python verifier](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/BVC-measurements-1.1.4.zip) · [Original offline replay in Russian](https://github.com/jabrailkhalil/xynapse/releases/download/assistant-v1.1.4-bvc.0.2.0-rc.2/BVC-demo-1.1.4.html)

## Earlier work

The [60-task study](../research/bvc-evaluation/main60/articles) covers a separate planning workflow. Its papers discuss [budget allocation](../research/bvc-evaluation/main60/articles/latex/01_adaptive_budget_bvc.tex), [reproducibility](../research/bvc-evaluation/main60/articles/latex/02_reproducible_evaluation_bvc.tex) and [planning before implementation](../research/bvc-evaluation/main60/articles/latex/03_upfront_bvc_vibecoding.tex).
