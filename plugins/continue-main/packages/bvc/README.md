# `@xynapse/bvc`

Plan a code change within a call budget. Give BVC a task, ordered roles and
one streaming model adapter. It returns a Markdown plan or an explicit
failure or cancellation, plus a trace. If you already have patches, you can
instead [rank them without a model](#rank-existing-patches).

**A plan still needs review, implementation and tests.** Every SDK result
has `verification: "not_run"`. The SDK has no runtime dependencies. The host
provides networking, credentials, context, persistence and any executable
verification. The package itself reads no repository files and runs no tools.

## Install from a local archive

Use Node.js 20+ and ES modules. The public entry point is `@xynapse/bvc`.
TypeScript declarations ship with it. For TypeScript use `NodeNext` or
another resolution mode that supports package exports, with `AbortSignal`
types from Node or the DOM. No registry release is required.

1. In the package source directory, with development dependencies available,
   run `npm pack`. The prepack script builds `dist`. With a freshly built
   `dist` you can also use `npm pack --offline --ignore-scripts`.
2. From your application, install the resulting archive by its actual name.
   For example, with the archive copied to the application directory, run
   `npm install --offline --ignore-scripts ./xynapse-bvc-0.2.0-rc.2.tgz`.
3. Run a fixture with no provider or API key. The first attempt has no
   confirmed end. With a one-call cap the run fails. With room for a second
   attempt it returns the Developer's plan.

```sh
node node_modules/@xynapse/bvc/examples/first-valid.mjs
```

For a local workspace you can also use a `file:` dependency on the built
package directory. Rebuild after editing the SDK sources.

## Choose a mode

| If you need                                       | `options.mode`        | Behavior                                                                                      |
| ------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------- |
| Reports from several roles and a synthesis        | `"council"` (default) | Analyze independently, critique when the diagnostics and budget allow, then synthesize.       |
| One planning call                                 | `"single"`            | Send the task directly to the synthesis model.                                                |
| One acceptable proposal as soon as possible       | `"first-valid"`       | Try roles in order and return the first confirmed, well-formed proposal unchanged.            |
| A reproducible choice from fixed alternatives     | `"pairwise"`          | Collect proposals, compare eligible plans and return a certified choice unchanged or abstain. |
| A heuristic to skip multi-role work on some tasks | `"adaptive"`          | Use an uncalibrated task-text heuristic to choose the initial route.                          |
| A baseline with predetermined critique rounds     | `"fixed"`             | Run each configured round that fits, reserving synthesis.                                     |

Configure 1–8 roles with distinct nonempty names and a `modelId` for each.
Pairwise requires 2–4 roles. Several roles may use the same model.
`distinctModels` counts attempted model IDs, so aliases can inflate this count.
The first role's model handles synthesis or judging unless you pass
`synthesisModelId`. Each proposal still uses its own role's model.

Hosts that display the routing diagnostics can import `computeBvcPreflight`
and `evaluateBvcCritique` directly. Their public types are
`BvcPreflightResult`, `BvcPreflightSignals`, `BvcCritiqueInput` and
`BvcCritiqueDecision`. These helpers make no provider calls.

## Integrate the stream

```ts
import { runBvc, type BvcModelAdapter } from "@xynapse/bvc";

export async function planRepair(
  adapter: BvcModelAdapter,
  signal: AbortSignal,
) {
  for await (const event of runBvc({
    task: "Preserve numeric zero when applying defaults",
    context: "The parser in src/parse.ts uses a truthiness check.",
    roles: [
      { name: "Developer", modelId: "writer" },
      { name: "Reviewer", modelId: "reviewer" },
      { name: "Tester", modelId: "writer" },
    ],
    adapter,
    signal,
    options: { mode: "first-valid", maxCalls: 3 },
  })) {
    if (event.type !== "complete") continue;
    const result = event.result;
    if (result.status === "planned" && result.plan) {
      return { plan: result.plan, role: result.firstValid?.selectedRole };
    }
    throw new Error(result.reason);
  }
  throw new Error("Missing final event");
}
```

The `adapter.stream(request)` method returns an async iterable. Forward
`request.modelId`, `messages`, `maxOutputTokens` and `signal` to your provider.
Use `request.phase` and `role` to distinguish calls. Each chunk may carry
any of the following fields.

| Field          | Contract                                                                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`         | A new fragment of the visible assistant answer. Keep private reasoning, tool calls and previously emitted fragments out of it.                                                                                    |
| `finishReason` | Map a confirmed normal end to `"stop"`, a length limit to `"length"`, a refusal or content block to `"refusal"`. Omit this field or use `"unknown"` when completion is unconfirmed. Never infer success from EOF. |
| `usage`        | Cumulative `{ inputTokens, outputTokens }` for this request, including reported reasoning tokens. The last valid counts replace earlier counts.                                                                   |

Throw on a failed request. A late stream error can invalidate apparently
complete text. Only consume a plan from a terminal `complete` event with
`status === "planned"`. Live `text` events can include rejected drafts and
judgments. Validation of the input and options can throw during iteration
before any model call.

Synthesis accepts an unconfirmed end by default for compatibility. Set
`requireConfirmedSynthesis: true` to reject it. Known length limits and
refusals disqualify a final answer. **Both selection modes always require
explicit normal completion**, even when this option is false.

## First eligible proposal

Use `first-valid` for a low-cost starting point. Each role gets its own
instructions and the same task and context. BVC checks the proposal with
`isValidPlanContent`. It expects a `# Project Plan` title and six nonempty
Markdown sections headed `## Description`, `## Disputed Decisions`,
`## File Structure`, `## File Descriptions`, `## Implementation Order` and
`## Technologies`. The check concerns structure alone.

The strict validator is unchanged. For proposal modes, opt in with
`normalizeProposalHeadings: true` to admit an otherwise well-formed
proposal with a uniform one-level Markdown shift. Only the seven exact
headings change. Ambiguous templates, empty sections, truncated responses
and missing completion markers still fail. `result.history` keeps the
raw replies. `result.firstValid?.normalizedRoles` or
`result.pairwise?.normalizedRoles` records corrections.
Validate content and run tests separately.

The default limit is one attempt per role. A lower `maxCalls` can end the
search early. Inspect `result.firstValid?.excluded` and `selectedRole`.
There is no comparison or further model rewrite. Do not pass `pairwiseObjective` in this
mode. See the [complete offline example](./examples/first-valid.mjs).

## Pairwise selection

Opt in with `options: { mode: "pairwise", pairwiseObjective: "calls", maxCalls: 9 }`
for three roles. [Run the offline example](./examples/pairwise.mjs) to see
a winner at nine allowed calls and an early abstention at five.

1. Each role proposes once under the same eligibility rules as `first-valid`.
   Identical strings share a slot. Larger groups take priority, then the
   earliest proposing role. No eligible plan means failure. One distinct
   plan wins without a judge.
2. Each directed query shows the judge the task, context and two complete
   proposals, without earlier votes or role labels. The exhaustive reference
   presents each pair in both orders. After trimming whitespace, only
   `A`, `B` and `TIE` count. A win awards two points to the chosen plan,
   a tie one to each. Equal totals favor the earlier slot.
3. Stop when every possible assignment to the missing scores gives the
   same winner. An unavailable answer stays unresolved and that direction
   cannot be retried. When even the best future answers cannot certify a
   winner within budget, the run returns `failed` without a plan.

A certificate preserves the exhaustive selection **on the same fixed
response table**. Reissuing prompts can change the table. The schedule can
skip the reverse comparison when the winner is already forced.

### Budget and schedule

`maxCalls` includes proposals. For `k` roles the default is `k²` and the
minimum accepted limit is `k`. With `n` distinct eligible plans, at most
`n × (n − 1)` comparisons remain. For 2, 3 or 4 distinct plans the earliest
possible certificate needs 1, 3 or 5 favorable comparisons respectively.
For example, four proposals and a total limit of eight leave only four
comparisons. If all four are distinct and eligible, BVC abstains before
asking the judge.

| `pairwiseObjective` | Use when                                                                                                             | Limit                                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `"calls"` (default) | Minimize expected comparisons under the design prior at full budget.                                                 | A short cap affects stopping. The order can cost more than greedy on an individual table.                                      |
| `"prompt"`          | Some pairs require much longer prompts.                                                                              | Prices approximate input size using Unicode code points in both messages. They omit output length, tokenization and discounts. |
| `"coverage"`        | Maximize the modeled probability of a certificate by a binding cap, then minimize expected calls.                    | After an unknown vote it uses the ordinary `calls` order with the budget check. Actual coverage can differ.                    |
| `"guarded"`         | Require no more comparisons than the reference greedy policy on each fixed table at full budget, including failures. | At a lower cap it retains every greedy certificate, but may spend more before abstaining.                                      |
| `"known"` | Choose the audited tree for the available comparison slots. Match or beat greedy on calls and preserve all its certificates at this fixed cap. | Counts logical attempts, including local rejections. Never change the cap mid-run. |

Greedy is a research comparator. The SDK has no `"greedy"` objective.
The `known` family picks a separate order for each cap. See [which cost
guarantee applies](./RESEARCH.md#which-cost-guarantee-applies).

### Use the controller on your own candidates

The lower-level functions accept one to four fixed candidates. Freeze
their priority before the first question. Pass a list of directed
`{ left, right, verdict }` ballots and the **remaining comparison count**.
Use `"unknown"` for a failed direction, leaving unasked directions absent.
The SDK records the ordered trace in `result.pairwise`. Its `candidates`
map slot indices to role names and its `ballots` preserve display order.
The optional `decision` can be absent on cancellation or when no plan
qualified.

```js
import { decideBvcPairwise } from "@xynapse/bvc";

const votes = [{ left: 0, right: 1, verdict: "unknown" }];
const step = decideBvcPairwise(2, votes, 1);
if (step.next) {
  // The reverse presents candidate 0 on the right. Our fixture chooses B.
  votes.push({ ...step.next, verdict: "B" });
}
const final = decideBvcPairwise(2, votes, 0);
console.log(final.winner); // 0, including the worst-case priority tie
```

- Check `winner !== undefined` because zero can win. Otherwise ask `next`
  if present. If both are absent, abstain. With a budget, `minimumAdditional`
  is the shortest possible favorable continuation. A value of `null` means
  certification is impossible. A finite value need not be achieved.
- Calling `decideBvcPairwise` without a budget skips the feasibility check.
  Supply the full remaining comparison count to match `runBvc` even when
  all directions fit. This can stop a run earlier after failed votes.
- `decideBvcBudgetedPairwise` takes the same arguments and requires a
  remaining budget. `decideBvcGuardedPairwise` accepts only its own ordered
  prefix. Never splice in a different schedule's ballots.
- `decideBvcKnownCapPairwise(n, cap, ballots = [])` takes the **original**
  total comparison cap from 0 to `n * (n - 1)` on every step. This differs
  from functions that take remaining calls. Four proposals with
  `maxCalls: 12` leave eight comparisons if all four attempts are made
  and every proposal is distinct. The controller freezes the clipped
  comparison limit in `result.pairwise.comparisonCap`. A local input
  rejection occupies a direction, even if it causes no HTTP dispatch.
  Check the [fourth-question example](./examples/known.mjs).
- `createBvcPairwiseScheduler(n, prices)` returns a function of
  `(ballots, remainingCalls)`. Supply one fixed integer price from 1 to 512
  per unordered pair, symmetric under reversal. The order for four plans is
  `01, 02, 03, 12, 13, 23`. `scaleBvcPairwiseCosts` normalizes positive
  safe integers so the maximum becomes 512. The budget still counts calls.
  Reuse the scheduler to avoid rebuilding its value table.

[Compare all four schedules on one table](./examples/schedules.mjs).
At the same four-call cap some orders can certify a winner while others
abstain because they reveal different directions.

## Rank existing patches

`selectBvcPatchByAgreement` accepts two to four unified diffs or `null`
for a missing patch. Optionally pass a permutation of all original indices
in priority order. The default is input order.

```js
import { selectBvcPatchByAgreement } from "@xynapse/bvc";

const patches = [
  "--- /dev/null\n+++ b/options\n@@ -0,0 +1 @@\n+strict",
  "--- /dev/null\n+++ b/options\n@@ -0,0 +1,2 @@\n+strict\n+trace",
  "--- /dev/null\n+++ b/options\n@@ -0,0 +1 @@\n+trace",
  null,
];
const choice = selectBvcPatchByAgreement(patches, [2, 0, 1, 3]);
console.log(choice.selected, choice.missing); // 1, [3]
```

The selector normalizes CRLF and trims trailing whitespace at the end of
each patch. It groups identical nonempty patches. It ranks groups by
multiplicity, then by the sum of Jaccard similarities to other distinct
groups, then by priority. Features are distinct signed, trimmed changed
lines. It skips header-like lines beginning with `+++ ` or `--- `. Paths,
locations, repeated lines and ordering do not affect similarity. With
only two distinct groups the similarity sums are equal.

`selected` is the representative's original index or `null` for an empty
pool. Inspect `ranking`, `priorityTie` and `missing` before using it. The
selector does no model work, patch application or testing. A malformed
nonempty diff can win. Validate candidates separately.

## Budgets, traces and cancellation

- For `council`, `adaptive` and `fixed`, the SDK defaults to one critique
  round and `k × (maxCritiqueRounds + 1) + 1` calls. Analysis, recovery and
  critique share the limit while reserving one synthesis call. Fewer than
  two roles or a budget below `k + 1` routes directly to a single plan.
  Insufficient structured decisions or unresolved disagreement can also
  change the final route to `single` after reports were collected.
- `analysisMaxTokens` limits reports and proposals. `critiqueMaxTokens`
  limits critiques and comparisons. Recovery and synthesis have their own
  limits. `maxPromptChars` and `maxResponseChars` are separate text limits.
  Peer reports may be excerpted, recorded as `omittedEvidenceChars`.
  Oversized prompts that still cannot fit get `input_limit` without a
  provider attempt. A comparison rejected this way remains unresolved.
- Pass an `AbortSignal` to the run and honor the per-request signal in your
  adapter. `callTimeoutMs` defaults to 120,000. A timeout ends the SDK wait.
  A provider that ignores cancellation may keep doing work.
- Inspect `result.calls`, `callsUsed`, `callLimit`, `history`, `reason`,
  `reportedUsage` and `usageComplete`. `callsUsed` counts attempted adapter
  requests. The trace can also contain unattempted calls. Missing usage
  makes totals partial. Hidden retries, elapsed time and money require
  separate accounting. Protect traces as sensitive, untrusted content.

## Xynapse Assistant

The extension uses the SDK source. These are IDE commands, separate from
the npm package.

```text
/bvc medium Preserve zero values in the parser
/bvc --first-valid Preserve zero values in the parser
/bvc --pairwise Preserve zero values in the parser
```

Use one leading mode flag. In the BVC dialog choose the proposal mode,
call limit and, for pairwise selection, the schedule. **Decide under cap**
is available below the full limit. With the default four roles, easy,
medium and hard council budgets are 5, 9 and 13 calls. First-valid allows
1–4 calls and pairwise allows 4–16.

Default role order is Architect, Developer, Reviewer, Tester. The text
command prefers the selected chat model when available and cycles through
available models. Explicit role choices in the dialog determine the order
and model assignments. The first role supplies the judge or synthesis
model. The IDE requires confirmed synthesis and can shorten context before
it reaches the SDK. It reports separately whether a plan was saved or
only previewed.

## Development

From this package directory run `npm test` to build and test or
`npm run demo` to run the [offline council](./examples/offline.mjs).
See [RESEARCH.md](./RESEARCH.md) for the decision rule and offline replay instructions.
Licensed under [Apache-2.0](./LICENSE).
