import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

// Load only the reviewed bundle slices selected by check.py. Never activate VS Code.
// F/l/ult stand in for the bundler initialization and unused prompt dependencies.
// ojt supplies empty planning context. tQn captures the SDK boundary, with no plan.
const parts = JSON.parse(readFileSync("core.json", "utf8"));
const source = `
  "use strict";
  const F = fn => fn, l = () => {}, ult = l, OAe = {}, eLe = "{name}";
  const ojt = async () => ({content: "", truncated: false});
  const dI = String, plt = roles => roles.map(r => r.name).join(", ");
  async function* tQn({task, roles, options}) {
    captured.push({task, roles: roles.map(r => [r.name, r.modelId]), options});
  }
  ${parts.input}
  njt(); aQn();
  ${parts.adapter}
  (${parts.command})
`;

export async function receive({ title, legacySlashCommandData: event }, expected) {
  const { mode, roles, task, limit, objective, repair, preview } = expected;
  assert.equal(title, "Fixture A");
  assert.equal(event.command.name, "bvc");
  assert.equal(event.command.source, "built-in-legacy");
  assert.equal(event.command.isLegacy, true);
  assert.equal(event.command.params?.bvcPreviewOnly === true, !!preview);
  const newline = event.input.indexOf("\n");
  assert(newline > 0);
  assert.equal(event.input.slice(newline + 1), task);
  const wire = JSON.parse(event.input.slice(0, newline));
  assert.deepEqual(wire.roles, roles);
  assert.equal(wire.saveDiscussion, !preview);
  if (mode !== "council") {
    const maximum = mode === "pairwise" ? roles.length ** 2 : roles.length;
    assert.deepEqual(wire.bvcParams, {
      mode,
      ...(objective && objective !== "calls" ? { pairwiseObjective: objective } : {}),
      ...(repair ? { normalizeProposalHeadings: true } : {}),
      ...(limit < maximum ? { maxCalls: limit } : {}),
    });
  } else assert.equal(wire.bvcParams.mode, "council");

  const captured = [];
  const command = runInNewContext(source, { captured }, { timeout: 1000 });
  const chat = ["Fixture A", "Fixture B"].map(title => ({
    title, streamChat() { throw Error("Provider must never run"); },
  }));
  const config = { modelsByRole: { chat }, selectedModelByRole: { chat: chat[0] } };
  let output = "";
  for await (const chunk of command.run({
    config, llm: chat[0], ide: {}, abortController: new AbortController(),
    input: event.input, params: event.command.params, contextItems: event.contextItems,
    selectedCode: event.selectedCode,
  })) output += chunk;
  assert.equal(captured.length, 1, "Expected exactly one SDK invocation");
  const [call] = JSON.parse(JSON.stringify(captured));
  assert.equal(call.task, task);
  assert.deepEqual(call.roles, roles.map(({ name, modelTitle }) =>
    [name, (modelTitle === "Fixture A" ? "M1 " : "M2 ") + modelTitle]));
  assert.equal(call.options.mode, mode);
  assert.equal(call.options.maxCalls, limit);
  assert.equal(call.options.pairwiseObjective, objective);
  assert.equal(call.options.normalizeProposalHeadings, repair ? true : undefined);
  assert(output.includes("**Budget:** " + limit + " provider calls"));
  if (objective) assert(output.includes("**Schedule:** " + objective));
  return call.options;
}
