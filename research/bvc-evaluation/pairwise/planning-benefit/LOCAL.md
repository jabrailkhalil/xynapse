# A local comparison benchmark for Xynapse Assistant 1.1.4

We gave the architecture planner 16 fixed design briefs in Russian. Each
came with a goal, a risk, two to four named options and two steps. The
question was whether early stopping reproduced the winner of a complete
two-way vote, and how many comparison requests that saved. See the
[design recorded before inference](PROTOCOL.md) and [input file](tasks.json).

| Options | Tasks | All directed queries | 1.1.4 (full cap) | 1.1.3 cap | Certificates at 1.1.3 cap |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 3 | 6 | 3 | 3 | 3 |
| 3 | 8 | 48 | 42 | 42 | 8 |
| 4 | 5 | 60 | 48 | 32 | 2 |
| Total | 16 | 114 | 93 | 77 | 13 |

| Selection rule | Input tokens | Output tokens | Total tokens | Winners matching all votes | Abstentions |
| --- | ---: | ---: | ---: | ---: | ---: |
| All directions | 47,784 | 228 | 48,012 | 16 | 0 |
| Full cap | 38,985 | 186 | 39,171 | 16 | 0 |
| 1.1.3 cap | 32,318 | 154 | 32,472 | 13 | 3 |

**At full budget the planner saved 21 requests (18.42%) and 8,841
tokens (18.41%) across the 16 tasks.** Eleven tasks used fewer requests.
We compared the same options with the same recorded judgments in each
condition. In the five four-option cases the full cap is twelve. The
previous cap of eight consumed 32 queries and 13,462 tokens against 60 and
25,224 for exhaustive voting. Three of these runs stopped after seven
queries because no single remaining answer could certify a winner. Treat
those abstentions separately from savings at equal coverage. Neither
planner returned a different winner from the full table.

## What the judge actually distinguished

Qwen chose the left option 107 times and the right option seven times.
It gave no explicit ties. In twelve tasks every option tied on points
after reversal, so list priority determined the winner. The four tasks
with a unique top score were `context`, `queue`, `session` and `audit`.
For `session` the planner selected option 1 (zero based) after seven
comparisons with the full cap and six with the 1.1.3 limit. For `history`
the answer depended on priority after all twelve queries, while the
planner with the 1.1.3 limit abstained.

This measures selection on prepared designs. It does not assess whether
the chosen architecture is better, or how often comparable tasks arise.
Writing, revising and implementing plans cost nothing in this experiment
because none of those stages ran. An application that pays for them needs
to include those costs separately. The token figures are sums of the
server's usage counters, which can include reused prompt tokens. No elapsed
time, energy or monetary saving is inferred.

## What ran

The benchmark loads the actual `compare` and `requester` functions from
`gui/src/components/architecture/planning.ts` and their SDK dependencies
from `packages/bvc/src` in the same `plugins/continue-main` tree.
The application displayed version 1.1.4 and the SDK package version was
0.2.0-rc.2. The harness replaces the IDE transport with a local llama.cpp
chat-completion adapter. It passes the exact messages to a single
loopback server without a provider account. Transport uses non-streaming
responses to obtain usage and delivers one assistant chunk to the GUI
requester. The IDE window and provider-specific adapters are outside this test.

For each task, the full-cap policy first made live calls with its own
adaptive order. The harness then filled each unasked orientation once
using the same system instruction, shared fields and option schema captured
from `compare`. Finally, on each four-option task, it invoked `compare`
again at budget eight from an empty prefix, reading the frozen responses
and checking every prompt hash. Cases with two or three options have the
same caps in 1.1.3 and 1.1.4 and therefore share the same trace. The stored field
`standard` denotes the 1.1.3 cap. Version 1.1.4 uses `full` by default.

The acquisition used 114 physical calls, including the 21 additional
calls needed to check the reference. The dispatch ledger had 114 unique
message digests. There were no repeated directions, retries, incomplete
finishes or invalid votes. The three selection costs in the tables are
standalone logical totals. Do not add them together as physical use.

## Offline verification

Run from the repository root. Python 3.11+ needs only the standard
library. The Node check requires Node 20+ and the GUI development
dependency esbuild. We used Python 3.12, Node 22.21.1 and esbuild 0.25.9.
Neither command starts a model or requires credentials.

```powershell
$b = "research/bvc-evaluation/pairwise/planning-benefit"
python -B "$b/verify.py"
node --test "$b/bench.test.mjs"
```

[verify.py](verify.py) can also run separately with just [tasks.json](tasks.json)
and [qwen.json](qwen.json). It independently checks the recorded winners
by score bounds, tests for earlier certificates, enumerates favorable
extensions at early abstentions, and recomputes counts by size.
The Node test additionally reconstructs the GUI requests and policy paths.
[check.mjs](check.mjs) verifies each prefix by enumerating valid score
completions until two different winners occur or every completion agrees.
Synthetic checks include malformed answers, ties and tampered evidence.

## New local collection

Use a trusted local llama.cpp executable and local
Qwen2.5-Coder-7B-Instruct Q4_K_M weights. [qwen-meta.json](qwen-meta.json)
records the executable and model SHA-256 digests and server flags. Supply
paths explicitly. The output directory must be new.

```powershell
$b = "research/bvc-evaluation/pairwise/planning-benefit"
$dest = "tmp/benefit-local/new-run"
python -B "$b/local.py" tmp/bvc-lab/llama/llama-server.exe tmp/bvc-lab/qwen2.5-coder-7b-instruct-q4_k_m.gguf $dest
python -B "$b/verify.py" "$dest/result.json" --collection $dest
```

The launcher binds to 127.0.0.1 on a temporary port, disables the server
UI and stops the server on exit. Use a trusted, isolated machine for
this unauthenticated local service. Server logs can contain local paths.
Keep them private. Only the sanitized result and model metadata belong
in a public distribution. A transport or usage error interrupts the run.
A fresh run may produce different judgments even at temperature zero.

## Reusing the harness

`await run(judge, onVote)` in [bench.mjs](bench.mjs) calls the supplied
judge with `{id,left,right,messages,temperature,maxTokens,sha256}`. Return
`{text,finish,input,output}` with usage counts. The optional second
argument receives sanitized rows as they are collected. `await replay(rows)`
regenerates the result without sending any requests. The production parser
treats text other than a trimmed A, B or TIE as unknown. Finish status is
reported separately because the GUI passes only text to the parser.

The result includes the LF-normalized input digest, rows in dispatch order,
paths and summary. A row is addressed by task ID and zero-based option
indices. Its digest covers UTF-8 bytes of `JSON.stringify(messages)`.
A path encodes each directed comparison as `n * left + right`.
A null winner means abstention. The labels `full` and `fill` in the rows
distinguish live planner requests from queries added for the exhaustive
check. The 1.1.3 budget replays use only those recorded rows.
