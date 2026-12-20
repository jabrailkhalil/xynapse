# How BVC compares fixed alternatives

A pairwise decision answers one question. With the candidates, their priority order and the observed judgments fixed, can any assignment of the remaining votes change the winner? A plan still needs a review and an implementation test. See the [API guide](./README.md) for admission, budgets and adapter contracts.

## Reading a certificate

Each pair can be presented in both orders. A win gives two points to the chosen option. A tie gives each one point. Equal final totals favor the earlier candidate. A failed comparison stays unresolved and consumes its direction.

For each candidate, the lower bound is the number of points already awarded. Its upper bound adds two for every unresolved direction involving that candidate. A winner is certain when its lower bound exceeds every earlier candidate’s upper bound and at least matches every later candidate’s upper bound.

If this test fails for a candidate, the unresolved votes can favor a rival while giving the candidate no further points. These assignments agree on their shared directions. This is why the test also detects when the observations are insufficient.

For example, A has priority over B. A wins their first comparison, so its lower bound is two. Even if B wins the reverse presentation, B can reach only two. A is already certain to win. If B had priority, a second comparison would matter.

## Which cost guarantee applies?

Use the same candidate priority, potential answers in both orders and stopping rules when comparing schedules. A new model call may produce a different answer. A savings claim for a fixed set of judgments concerns logical comparison slots. Network retries, token costs and elapsed time can differ.

| Schedule | What determines the order |
| --- | --- |
| `calls` | Minimize the expected number of comparisons under a design distribution at full budget. |
| `prompt` | Assign fixed relative costs to pairs using prompt lengths. |
| `coverage` | Under a binding cap, maximize the modeled probability of a decision, then minimize expected comparisons. An unavailable vote switches the ordering back to `calls`. |
| `guarded` | Retain every decision the reference greedy rule can certify by the same cap. Its comparison count is bounded by the greedy count at full budget. |
| `known` | Choose one schedule for the original comparison cap. It retains every greedy certificate and uses at most the greedy number of slots at that cap. |

The reference greedy rule starts with the candidate with the largest lower bound, using earlier priority to break ties. It chooses the challenger with the largest upper bound, then largest lower bound, then earlier priority. It prefers a direct comparison, then a comparison involving the challenger, then one involving the leader. Remaining ties use ascending pair order with the earlier candidate shown on the left first.

For `decideBvcKnownCapPairwise` pass the same original cap on every step. Append only the requested direction and its verdict to the history. The [fourth-query example](./examples/known.mjs) shows how a different cap can change the next comparison.

## Replay the examples

From the built SDK directory, use Node.js 20 or newer. These examples use synthetic responses and run without a provider.

```sh
node examples/first-valid.mjs
node examples/pairwise.mjs
node examples/schedules.mjs
node examples/known.mjs
```

The [Assistant 1.1.4 example set](https://github.com/jabrailkhalil/xynapse/tree/assistant-v1.1.4-bvc.0.2.0-rc.2/research/bvc-evaluation/pairwise/planning-benefit) also includes recorded judgments for 16 design tasks and offline checks. The replay holds the alternatives fixed. It measures comparison work on those examples. Generation, critique, implementation and testing are separate costs.
