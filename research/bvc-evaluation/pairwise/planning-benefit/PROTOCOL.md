# Architecture selection in Xynapse Assistant 1.1.4

Local protocol fixed before model calls, 20 December 2026 UTC. This is a
small designed workload for the **comparison stage**. Authoring and judging
the quality of the alternatives are outside the measured objective.

Use every entry in tasks.json in order. SHA-256 over UTF-8 with LF is
`270ec8560f5a7df60e8e6894efe51d5ac5d43417719d6f402872e1f2fc7058f0`.
These are 16 authored Russian design problems, three with two options,
eight with three and five with four. Keep listed priorities, empty notes
and empty reviews. No generated draft, critique, implementation or follow-up.

Use the actual GUI compare and requester with the bundled SDK sources.
Use local Qwen2.5-Coder-7B-Instruct Q4_K_M via llama.cpp, one slot at
8192, temperature 0, seed 127 and the GUI output cap of 32. For each task
run compare first with n(n-1) comparisons available. Collect every unasked
direction once in increasing left, then right index. Preserve one outcome per
direction. Parse like the GUI, count unknowns and non-stop finishes separately.
Do not resample invalid results. Interrupt on transport or usage errors.
No model text other than normalized verdicts is released.

Primary comparison: total requests and recorded input plus output tokens
for the full-cap policy versus every directed comparison. Verify every
certificate independently of the SDK and compare with the exhaustive
answer, including abstentions. Report each task, totals by size and pooled
totals. The five four-option cases also replay at eight queries from the
root, counting both directions of every comparison separately. Record
abstentions, wrong winners and unavailable votes. Aggregate by summing
before taking ratios. All rows stay in the denominator. Logical replay
costs describe processing these fixed responses once per policy. Count
physical model calls used for filling the table separately. Cache reuse
in a replay is not a new inference.

The tasks were written for this diagnostic. There is no random sampling,
inference to other projects or measurement of solution quality. Another
judge may change every ballot. Report any such run separately.
