// Load only the shipped planner logic and SDK. No IDE, model or network on import.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { summarize } from "./check.mjs";

const gui = new URL("../../../../plugins/continue-main/gui/", import.meta.url);
const src = fileURLToPath(new URL("src/components/architecture/", gui));
const esbuild = createRequire(new URL("package.json", gui))("esbuild");
const bundle = esbuild.buildSync({
  stdin: {
    contents: 'export {compare, requester} from "./planning"; export {validateBlueprint} from "./blueprint"; export {parseBvcVerdict} from "../../../../packages/bvc/src/pairwise";',
    resolveDir: src, loader: "ts",
  },
  bundle: true, platform: "node", format: "esm", write: false,
  target: "node20", minify: true, legalComments: "none",
});
const { compare, requester, validateBlueprint, parseBvcVerdict } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

const sha = value => createHash("sha256").update(value).digest("hex");
const source = readFileSync(new URL("./tasks.json", import.meta.url), "utf8").replaceAll("\r\n", "\n");
export const tasksHash = sha(source);
assert.equal(tasksHash, "270ec8560f5a7df60e8e6894efe51d5ac5d43417719d6f402872e1f2fc7058f0");
const cases = JSON.parse(source);
assert.equal(new Set(cases.map(t => t.id)).size, 16);
for (const t of cases) assert.deepEqual(validateBlueprint(t.plan), t.plan);

export async function run(judge, onVote = () => {}) {
  const rows = [], paths = [], hashes = new Set();
  for (const { id, task, context, plan } of cases) {
    const n = plan.options.length, m = n * (n - 1);
    const signal = new AbortController().signal;
    const table = new Map(), pos = opt => plan.options.findIndex(x => x.name === opt.name);
    let instruction, common, stage = "full", asked = 0;
    const transport = {
      async *llmStreamChat({ messages, completionOptions }) {
        const { A, B } = JSON.parse(messages[1].content);
        const left = pos(A), right = pos(B), key = n * left + right;
        assert(left >= 0 && right >= 0 && left !== right);
        const sha256 = sha(JSON.stringify(messages));
        const { temperature, maxTokens } = completionOptions;
        assert.equal(temperature, 0);
        assert.equal(maxTokens, 32);
        let row;
        if (stage === "default") {
          row = table.get(key);
          assert.equal(row.sha256, sha256);
        } else {
          assert(!table.has(key) && !hashes.has(sha256), "Duplicate dispatch");
          hashes.add(sha256);
          const { text, finish, input, output } =
            await judge({ id, left, right, messages, temperature, maxTokens, sha256 });
          assert.equal(typeof text, "string");
          assert(text.length <= 32000);
          assert(Number.isSafeInteger(input) && input > 0);
          assert(Number.isSafeInteger(output) && output >= 0);
          const verdict = parseBvcVerdict(text);
          row = { id, left, right, stage, sha256, verdict,
            finish: ["stop", "length", "content_filter"].includes(finish) ? finish : "other",
            input, output };
          table.set(key, row);
          rows.push(row);
          await onVote({ ...row });
          yield [{ role: "assistant", content: text }];
          return;
        }
        yield [{ role: "assistant", content: row.verdict }];
      },
    };
    const ask = requester(transport, "fixture", signal, () => { asked++; });
    async function capture(instructions, data, tokens) {
      const { A, B, ...shared } = data;
      if (!instruction) { instruction = instructions; common = shared; }
      assert.equal(instruction, instructions);
      assert.deepEqual(common, shared);
      return ask(instructions, data, tokens);
    }
    const select = async cap => {
      const vote = await compare(capture, { task, context }, { plan, notes: "", reviews: {} },
        cap, signal, () => {});
      const path = vote.ballots.map(({ left, right, verdict }) => {
        const key = n * left + right;
        assert.equal(table.get(key).verdict, verdict);
        return key;
      });
      return { cap, path, winner: vote.decision.winner ?? null };
    };
    const full = await select(m);
    assert.equal(asked, full.path.length);
    assert(instruction);
    stage = "fill";
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        if (i !== j && !table.has(i * n + j))
          await ask(instruction, { ...common, A: plan.options[i], B: plan.options[j] }, 32);
    assert.equal(asked, m);
    stage = "default";
    const standard = n === 4 ? await select(8) : full;
    assert.equal(asked, m + (n === 4 ? standard.path.length : 0));
    paths.push({ id, n, full, standard });
  }
  return { tasksHash, rows, paths, summary: summarize(rows, paths) };
}

// Reconstruct the exact GUI paths and all prompts, including requests used only
// to complete the table. Replaying a malformed response as "unknown" preserves
// the production parser's result without storing the original free text.
export async function replay(rows) {
  let index = 0;
  const result = await run(async request => {
    const r = rows[index++];
    assert.equal(request.sha256, r.sha256);
    return { ...r, text: r.verdict };
  });
  assert.deepEqual(result.rows, rows);
  return result;
}
