// Private loopback transport. Command line: port and a fresh results directory.
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { run } from "./bench.mjs";
const [port, out] = process.argv.slice(2);
assert(/^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535 && out);
const file = join(out, "dispatch.jsonl");
writeFileSync(file, "", { flag: "wx" });
let attempts = 0;
const result = await run(async ({ messages, temperature, maxTokens, sha256 }) => {
  appendFileSync(file, JSON.stringify({ attempt: ++attempts, sha256 }) + "\n");
  const res = await fetch("http://127.0.0.1:" + port + "/v1/chat/completions", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(120000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, max_tokens: maxTokens, temperature, seed: 127, stream: false }),
  });
  assert.equal(res.status, 200);
  const { choices, usage } = await res.json();
  assert.equal(choices.length, 1);
  assert.equal(usage.prompt_tokens + usage.completion_tokens, usage.total_tokens);
  return { text: choices[0].message.content, finish: choices[0].finish_reason,
    input: usage.prompt_tokens, output: usage.completion_tokens };
}, row => {
  appendFileSync(join(out, "votes.jsonl"), JSON.stringify(row) + "\n");
  if (attempts % 10 === 0) console.log(attempts, row.id);
});
assert.equal(attempts, 114);
writeFileSync(join(out, "result.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify(result.summary.groups.all));
