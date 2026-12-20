# How much does option priority matter?

This secondary diagnostic reuses the 16 authored briefs and the original
114 directed votes per judge in [qwen.json](qwen.json) and
[yandex.json](yandex.json). We examined the original results before doing
this analysis. No new model requests, alternatives or tasks were added.

Changing the order can affect both the tie rule and the scheduler's next
question. We kept each recorded response attached to the original pair in
its original presentation order. If priority position `i` contains option
`p[i]`, then a query at positions `i,j` reads the response to
`p[i],p[j]`. An A still favors the option on the left. We verify the SHA-256
of the actual two messages against the original request on every replay.
Changing the priority of two options does not imply reversing any verdict.

For each permutation we ran the GUI's `compare` and `requester` functions
with the SDK, starting from an empty history at each budget. **Assistant 1.1.4 defaults to the full budget** of `n(n-1)` queries,
namely 2, 6 or 12. The additional **limited** condition uses the earlier
1.1.3 default, `min(8,n(n-1))`. It differs only at four options. The
original data files call this condition `standard`. This diagnostic calls
it `limited` throughout its report. The
exhaustive control sums all directed scores in original option coordinates
and returns the earliest maximum in the **new** order. We independently
check each terminal certificate by considering possible completions.
A changed winner means a different original option, even if its new list
position is the same. The identity permutation must reproduce the archived
paths. All 228 responses in these two tables were usable.

## Equal weight per task

We first average over all orders of each task, then sum across the 16
tasks. Each row represents expected totals for one uniformly drawn
priority order per task. Savings divide the difference in expected totals
by the exhaustive total. Tokens sum recorded input and output usage.

| Judge | Budget | Queries | Tokens | Certificates out of 16 | Query saving |
| --- | --- | ---: | ---: | ---: | ---: |
| Qwen | Exhaustive | 114 | 48,012 | 16 | — |
| Qwen | Full | 92.25 | 38,817.25 | 16 | 19.08% |
| Qwen | Limited | 76.083 | 32,048.917 | 12.75 | 33.26% |
| Yandex | Exhaustive | 114 | 43,401 | 16 | — |
| Yandex | Full | 82.125 | 31,187.833 | 16 | 27.96% |
| Yandex | Limited | 71.417 | 27,205.875 | 13.375 | 37.35% |

The original fixed order cost 93 queries for Qwen and 76 for Yandex at
full budget. The original Yandex saving of 33.33% therefore depends in
part on the chosen priority. The lower costs of the limited run include abstentions.

## Exhaustive enumeration of priorities

There are 3 × 2! + 8 × 3! + 5 × 4! = 174 orders per judge. Counting
each order once gives four-option tasks 120 of 174 observations. The
following totals use that weighting and describe **logical replay costs**.

| Judge | Budget | Queries | Tokens | Certified | Abstentions | Incorrect winners |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Qwen | Exhaustive | 1,740 | 731,888 | 174 | 0 | 0 |
| Qwen | Full | 1,440 | 605,296 | 174 | 0 | 0 |
| Qwen | Limited | 1,052 | 442,856 | 96 | 78 | 0 |
| Yandex | Exhaustive | 1,740 | 658,736 | 174 | 0 | 0 |
| Yandex | Full | 1,271 | 479,670 | 174 | 0 | 0 |
| Yandex | Limited | 1,014 | 384,103 | 111 | 63 | 0 |

All 348 full-cap runs recovered the exhaustive winner for the corresponding
priority. The full-cap planner saved at least one query in 98 Qwen runs and
134 Yandex runs. Abstentions with the smaller cap account for every disagreement with
the exhaustive decision at that budget.

* Qwen gave four tasks a unique maximum. All 60 orders of those tasks
  selected the same original option at full budget. On the other twelve
  tasks every option tied for first. The winner changed from the original
  full-table choice on 81 of 174 orders.
* Yandex gave ten tasks a unique maximum, stable across all 124 orders.
  Four tasks tied across all options and two tied only at the top. The
  winner changed on 33 of 174 orders.
* Among the orders with unique maxima, the limited policy still abstained 6 times
  for Qwen and 39 times for Yandex. A unique full-table winner can be hard
  to certify early. For instance, Yandex gave the four options of
  `session` scores of 4, 8, 6 and 6. The same winner took 7 to 12 queries
  at full budget. The separately scheduled eight-query run certified that
  winner on only four of the 24 orders.

For a tie among `h` maxima, each of those options should win exactly
`n!/h` times. The check verifies this identity for every task. A tie in
total score is different from an explicit TIE reply. Repeated choices of
the left option in both directions can also split points evenly. These
permutations share the same judgments, so their counts do not measure
uncertainty across independent tasks or show that the winning designs are
better. No option generation or implementation costs are included.

## Reproduction

Use the repository root with Node and the installed GUI build dependency
described in [LOCAL.md](LOCAL.md). The first command recomputes all results
and checks the saved report. The optional second command replaces only
[order-check.json](order-check.json).

```powershell
$b = "research/bvc-evaluation/pairwise/planning-benefit"
node "$b/order-check.mjs"
node "$b/order-check.mjs" --write
```

Per-task `wins` arrays use original option indices. The aggregate
`expectedTotals` object stores exact numerators with divisor 24, weighting
each permutation by 12, 4 or 1 for two, three or four options. The
`differentFromOriginalWinner` field excludes abstentions. Each trace digest
covers one compact JSON record plus LF per ordering in task order, then
lexicographic permutation order. The script constructs all records locally
and checks every selected directed pair against its original identity.
