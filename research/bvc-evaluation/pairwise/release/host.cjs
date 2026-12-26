/** Runs inside the official VS Code extension test host, in a temporary profile. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { createHash } = require("node:crypto");
const vscode = require("vscode");

const root = process.env.BVC_TEST_ROOT;
const summary = { version: vscode.version, completed: [], requests: [] };
const write = () =>
  fs.writeFileSync(
    path.join(root, "test.json"),
    JSON.stringify(summary, null, 2),
  );
const plan = (value) =>
  [
    "# Project Plan",
    "## Description",
    "Preserve the numeric zero. " + value,
    "## Disputed Decisions",
    "Use a nullish check.",
    "## File Structure",
    "src/parser.ts",
    "## File Descriptions",
    "The parser supplies defaults.",
    "## Implementation Order",
    "1. Add a test for 0 and use n ?? 25.",
    "## Technologies",
    "TypeScript.",
  ].join("\n");
let candidate = 0,
  mode = "preview";
const folderChecks = [];
const fullId = process.env.BVC_TEST_FORMAT === "json";
const targetModel = fullId
  ? "gpt://bvc-fixture-folder/yandexgpt-5.1"
  : "gpt://bvc-fixture-folder/yandexgpt-5-pro/latest";
const mock = http.createServer(async (req, res) => {
  let payload = "";
  for await (const chunk of req) payload += chunk;
  if (!req.url.endsWith("/chat/completions")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [] }));
    return;
  }
  const body = JSON.parse(payload);
  if (mode.startsWith("folder-")) {
    const native = mode === "folder-runtime";
    folderChecks.push({
      address: req.url === "/yandex/v1/chat/completions",
      profile: body.model === targetModel,
      key:
        req.headers.authorization ===
        (native ? "Bearer " : "Api-Key ") + process.env.YANDEX_API_KEY,
      folder:
        req.headers[native ? "openai-project" : "x-folder-id"] ===
        "bvc-fixture-folder",
      clean:
        !payload.includes(process.env.YANDEX_API_KEY) && !("folderId" in body),
    });
  }
  const comparison = JSON.stringify(body.messages).includes(
    "Compare two proposed plans",
  );
  if (mode.startsWith("local-")) {
    // Opt-in wire test with a separately provisioned loopback model.
    // Forward only the synthetic fixture request. No client headers, network
    // destinations, server messages or credentials are copied to the report.
    const key = process.env.BVC_TEST_LOCAL_KEY;
    if (
      !key ||
      req.url !== "/v1/chat/completions" ||
      req.method !== "POST" ||
      body.model !== "qwen-coder-local" ||
      body.tools?.length ||
      summary.requests.length >= 10
    ) {
      res.writeHead(400).end();
      return;
    }
    const record = {
      mode,
      model: body.model,
      comparison,
      stream: !!body.stream,
      toolCount: 0,
      status: null,
    };
    summary.requests.push(record);
    write();
    const bridge = http.request(
      {
        hostname: "127.0.0.1",
        port: 18437,
        method: "POST",
        path: "/v1/chat/completions",
        headers: {
          authorization: "Bearer " + key,
          "content-type": "application/json",
        },
        timeout: 90000,
      },
      (reply) => {
        record.status = reply.statusCode;
        write();
        if (reply.statusCode !== 200) {
          reply.resume();
          res.writeHead(502).end();
          return;
        }
        res.writeHead(200, {
          "Content-Type": reply.headers["content-type"] ?? "application/json",
        });
        reply.on("error", () => res.destroy());
        reply.pipe(res);
      },
    );
    bridge.on("error", () => {
      if (!res.headersSent) res.writeHead(502).end();
      else res.destroy();
    });
    res.on("close", () => bridge.destroy());
    bridge.on("timeout", () => bridge.destroy());
    bridge.end(JSON.stringify({ ...body, temperature: 0, seed: 127 }));
    return;
  }
  const content = mode.startsWith("folder-")
    ? "Folder fixture answer"
    : mode === "runtime-loopback"
      ? "<think>private-test-marker</think>Runtime fixture answer\nfake-test-value"
      : comparison
        ? "A"
        : mode === "known-shifted"
          ? plan(++candidate % 2 ? "First" : "Second").replace(/^#/gm, "##")
          : plan(++candidate % 2 ? "First" : "Second");
  const truncated =
    (comparison && mode === "length") ||
    (!comparison && mode === "first-recovery" && candidate === 1);
  const reason = truncated ? "length" : mode === "missing-stop" ? null : "stop";
  summary.requests.push({
    mode,
    comparison,
    reason,
    stream: body.stream,
    toolCount: body.tools?.length ?? 0,
  });
  write();
  const base = { id: "bvc-test", created: 1, model: body.model };
  if (body.stream) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
    });
    for (const [delta, finish_reason] of [
      [{ role: "assistant", content }, null],
      [{}, reason],
    ]) {
      const frame = JSON.stringify({
        ...base,
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta, finish_reason }],
      });
      res.write("data: " + frame + (mode === "guarded" ? "\r\n\r\n" : "\n\n"));
    }
    res.end("data: [DONE]\n\n");
  } else {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ...base,
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content },
            finish_reason: reason,
          },
        ],
      }),
    );
  }
});

exports.run = async () =>
  exports.checkAssistant(
    process.env.BVC_TEST_BUNDLED || path.join(root, "vsix", "extension"),
  );

// The portable fixture loads a separate development probe. Its manifest is
// unrelated to the Assistant bundled inside the verified editor archive.
exports.checkAssistant = async (assistantPath) => {
  const marker = (name) => {
    summary.completed.push(name);
    write();
  };
  const work = path.join(root, "work");
  const output = path.join(work, "bvc-plan.md");
  assert.equal(
    path.resolve(vscode.workspace.workspaceFolders[0].uri.fsPath).toLowerCase(),
    work.toLowerCase(),
  );
  await new Promise((ok, fail) => {
    mock.once("error", fail);
    mock.listen(Number(process.env.BVC_TEST_PORT), "127.0.0.1", ok);
  });
  marker("loopback");
  try {
    const ext = vscode.extensions.getExtension("xynapse.xynapse-assistant");
    assert.ok(ext);
    summary.extension = ext.packageJSON.version;
    const candidateManifest = JSON.parse(
      fs.readFileSync(path.join(assistantPath, "package.json"), "utf8"),
    );
    assert.equal(candidateManifest.name, "xynapse-assistant");
    assert.equal(candidateManifest.publisher, "xynapse");
    assert.equal(path.resolve(ext.extensionPath).toLowerCase(), path.resolve(assistantPath).toLowerCase());
    assert.ok(["1.1.2", "1.1.3", "1.1.4", "1.1.5"].includes(candidateManifest.version));
    if (candidateManifest.version === "1.1.5") {
      assert.ok(!candidateManifest.preview, "Unexpected preview flag");
    }
    assert.equal(ext.packageJSON.version, candidateManifest.version);
    const api = await ext.activate();
    const palette = new Set(await vscode.commands.getCommands(true));
    for (const id of [
      "xynapse.openConfigFile",
      "xynapse.compareBvcPatches",
      "xynapse.openEnvironment",
      "xynapse.runtimeDoctor",
      "xynapse.runtimePrompt",
    ]) {
      assert.ok(palette.has(id), "Missing registered command " + id);
    }
    assert.ok(api && api.extension, "Missing test-only extension API");
    marker("activated");
    const { configHandler, ide } = api.extension;
    const { config } = await configHandler.loadConfig();
    assert.ok(config, "Could not load isolated configuration");
    const command = config.slashCommands.find((c) => c.name === "bvc");
    assert.ok(command?.run, "Built-in BVC command was not loaded");
    const model = config.modelsByRole.chat.find(
      (x) => x.title === "BVC host fixture",
    );
    assert.ok(
      model && model.apiBase?.startsWith("http://127.0.0.1:"),
      "Missing loopback model",
    );
    marker("configured");
    const format = process.env.BVC_TEST_FORMAT || "yaml";
    const settings = path.join(root, "home", ".xynapse");
    const expected = path.join(
      settings,
      format === "json" ? "config.json" : "config.yaml",
    );
    const previous = fs.readFileSync(expected);
    if (process.env.BVC_TEST_LOCAL_KEY) {
      assert.equal(model.model, "qwen-coder-local");
      summary.localProbe = [];
      const before = fs.readdirSync(work).sort();
      const task =
        "In src/parser.ts, parseLimit(n) returns n || 25. Preserve zero. " +
        "Use 25 only for null and undefined. Cover it with TypeScript tests.";
      for (const [policy, maxCalls] of [
        ["first-valid", 1],
        ["pairwise", 7],
      ]) {
        mode = "local-" + policy;
        const bvcParams = {
          mode: policy,
          maxCalls,
          normalizeProposalHeadings: true,
        };
        if (policy === "pairwise") bvcParams.pairwiseObjective = "known";
        const roles = ["Developer", "Reviewer", "Tester"].map((name) => ({
          name,
          modelTitle: model.title,
        }));
        const input =
          JSON.stringify({ difficulty: "medium", roles, bvcParams }) +
          "\n" +
          task;
        const start = summary.requests.length;
        let text = "";
        for await (const part of command.run({
          input,
          config,
          ide,
          llm: model,
          params: { bvcPreviewOnly: true },
          selectedCode: [],
          contextItems: [],
          history: [],
          abortController: new AbortController(),
        }))
          if (typeof part === "string") text += part;
        const calls = summary.requests.slice(start);
        const temporary = text.includes("temporary tab");
        const abstained = text.includes("No plan saved");
        const selected = /Selected P\d+/.test(text);
        const record = {
          policy,
          maxCalls,
          count: calls.length,
          comparisons: calls.filter((c) => c.comparison).length,
          temporary,
          selected,
          abstained,
          first: text.includes("No judge was used"),
          bytes: Buffer.byteLength(text),
          digest: createHash("sha256").update(text).digest("hex"),
        };
        summary.localProbe.push(record);
        write();
        assert.ok(!text.includes(process.env.BVC_TEST_LOCAL_KEY));
        assert.ok(calls.length >= 1 && calls.length <= maxCalls);
        assert.ok(calls.every((r) => r.status === 200 && r.toolCount === 0));
        assert.equal(
          temporary,
          !abstained,
          "Expected preview or explicit abstention",
        );
        if (policy === "first-valid") {
          assert.equal(record.comparisons, 0);
          if (!abstained) assert.ok(record.first);
        } else if (!abstained) {
          assert.ok(selected && text.includes("**Schedule:** known"));
        }
        assert.deepEqual(fs.readdirSync(work).sort(), before);
        assert.deepEqual(fs.readFileSync(expected), previous);
        marker(mode);
      }
      summary.ok = true;
      write();
      return;
    }
    let openTimeout;
    try {
      await Promise.race([
        vscode.commands.executeCommand("xynapse.openConfigFile"),
        new Promise((_, reject) => {
          openTimeout = setTimeout(
            () => reject(new Error("Config command never returned")),
            10000,
          );
        }),
      ]);
    } finally {
      clearTimeout(openTimeout);
    }
    const active = vscode.window.activeTextEditor?.document;
    assert.ok(
      active && !active.isUntitled,
      "Config command did not open a file",
    );
    assert.equal(active.uri.fsPath.toLowerCase(), expected.toLowerCase());
    assert.deepEqual(
      fs.readFileSync(expected),
      previous,
      "Opening config changed its bytes",
    );
    if (format === "json") {
      assert.equal(fs.existsSync(path.join(settings, "config.yaml")), false);
    }
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    marker("open-config-" + format);
    for (const name of ["bvc", "council"]) {
      const target = config.slashCommands.find((c) => c.name === name);
      assert.ok(target?.run, name + " is missing");
      const before = summary.requests.length;
      const bad = {
        roles: [{ name: "Unknown", modelTitle: "absent" }],
        saveDiscussion: false,
      };
      let diagnosis = "";
      for await (const part of target.run({
        input: JSON.stringify(bad) + "\nCheck setup.",
        config,
        ide,
        llm: model,
        params: {},
        selectedCode: [],
        contextItems: [],
        history: [],
        abortController: new AbortController(),
      })) {
        if (typeof part === "string") diagnosis += part;
      }
      assert.match(diagnosis, /model|role/i);
      assert.equal(
        summary.requests.length,
        before,
        name + " silently used another model",
      );
      assert.ok(!fs.existsSync(output));
      marker("reject-config-" + name);
    }
    const cases = [
      { step: "preview", calls: 3 },
      { step: "length", calls: 4, abstain: true },
      { step: "guarded", calls: 3, options: { pairwiseObjective: "guarded" } },
      {
        step: "known-shifted",
        calls: 3,
        options: {
          pairwiseObjective: "known",
          maxCalls: 3,
          normalizeProposalHeadings: true,
        },
      },
      { step: "budget", calls: 2, options: { maxCalls: 2 }, abstain: true },
      { step: "missing-stop", calls: 2, abstain: true },
      { step: "first-valid", calls: 1, first: true },
      { step: "first-recovery", calls: 2, first: true },
      { step: "save", calls: 3, save: true },
      { step: "save-again", calls: 3, save: true },
    ];
    const discussion = path.join(work, "bvc-discussion.md");
    const occupiedPlan = path.join(work, "bvc-plan-2.md");
    const occupiedNotes = path.join(work, "bvc-discussion-3.md");
    for (const { step, calls, options, abstain, first, save } of cases) {
      mode = step;
      candidate = 0;
      if (step === "save-again") {
        fs.writeFileSync(occupiedPlan, "existing plan", { flag: "wx" });
        fs.writeFileSync(occupiedNotes, "existing notes", { flag: "wx" });
      }
      const before = summary.requests.length;
      let text = "";
      const input =
        JSON.stringify({
          difficulty: "medium",
          roles: ["Developer", "Reviewer"].map((name) => ({
            name,
            modelTitle: model.title,
          })),
          saveDiscussion: true,
          bvcParams: { mode: first ? "first-valid" : "pairwise", ...options },
        }) + "\nPreserve zero.";
      for await (const part of command.run({
        input,
        config,
        ide,
        llm: model,
        params: { bvcPreviewOnly: !save && !abstain },
        selectedCode: [],
        contextItems: [],
        history: [],
        abortController: new AbortController(),
      })) {
        if (typeof part === "string") text += part;
      }
      summary.lastOutcome = {
        selection: text.includes("Selected P1"),
        temporary: text.includes("temporary tab"),
        first: text.includes("No judge was used"),
        abstained: text.includes("No plan saved"),
        saved: text.includes("Plan saved and opened"),
      };
      write();
      const last = summary.requests.slice(before);
      assert.equal(last.length, calls, step + " request count");
      assert.ok(
        last.every((r) => r.toolCount === 0),
        step + " must not expose tools",
      );
      if (first)
        assert.ok(
          last.every((x) => !x.comparison) && summary.lastOutcome.first,
        );
      if (step === "guarded") assert.ok(text.includes("**Schedule:** guarded"));
      if (step === "known-shifted") {
        assert.ok(text.includes("**Schedule:** known"));
        assert.ok(text.includes("**Comparison slots used** 1/1"));
        assert.ok(
          text.includes(
            "**Shifted headings corrected** for Developer, Reviewer",
          ),
        );
      }
      if (abstain) {
        assert.ok(
          summary.lastOutcome.abstained && !summary.lastOutcome.saved,
          step,
        );
      } else {
        assert.ok(
          summary.lastOutcome.selection || summary.lastOutcome.first,
          step,
        );
        if (!save) assert.ok(summary.lastOutcome.temporary, step);
      }
      if (!save) {
        assert.ok(!fs.existsSync(output) && !fs.existsSync(discussion), step);
      } else {
        assert.ok(summary.lastOutcome.saved, step);
        assert.equal(fs.readFileSync(output, "utf8"), plan("First"));
        assert.ok(fs.readFileSync(discussion, "utf8").includes("Verdict A"));
      }
      if (step === "save-again") {
        assert.equal(fs.readFileSync(occupiedPlan, "utf8"), "existing plan");
        assert.equal(fs.readFileSync(occupiedNotes, "utf8"), "existing notes");
        assert.equal(
          fs.readFileSync(path.join(work, "bvc-plan-4.md"), "utf8"),
          plan("First"),
        );
        assert.ok(fs.existsSync(path.join(work, "bvc-discussion-4.md")));
      }
      marker(step);
    }
    assert.ok(ide.writeNewFile, "The host must support exclusive creation");
    await assert.rejects(
      ide.writeNewFile(vscode.Uri.file(output).toString(), "overwrite"),
    );
    assert.equal(fs.readFileSync(output, "utf8"), plan("First"));
    marker("exclusive-create");
    // Test the user-visible route without a Lab runId. Keep the synthetic
    // response and diagnostics in temporary documents, never the report.
    async function readResult(id, arg) {
      const uri = await vscode.commands.executeCommand(id, arg);
      assert.equal(
        uri?.scheme,
        "xynapse-runtime",
        id + " did not return a result URI",
      );
      assert.ok(!uri.query && !uri.fragment && !uri.authority);
      assert.match(uri.path, /^\/(Diagnostics|Response)-[A-Za-z0-9._-]+\.txt$/);
      const doc = await vscode.workspace.openTextDocument(uri);
      assert.equal(doc.isDirty, false);
      const value = doc.getText();
      assert.ok(
        !value.includes("fake-test-value") &&
          !value.includes("private-test-marker"),
        "Unexpected internal value in a runtime result",
      );
      assert.ok(
        !value.toLowerCase().includes(root.toLowerCase()),
        "Unnecessary host path in a runtime result",
      );
      return value;
    }
    const callsBefore = summary.requests.length;
    const report = await readResult("xynapse.runtimeDoctor");
    assert.ok(report.startsWith("Xynapse runtime diagnostics"));
    assert.ok(
      report.includes("Configuration") && report.includes("Credentials"),
      "No structured check results in diagnostics",
    );
    assert.equal(summary.requests.length, callsBefore);
    marker("runtime-doctor");
    mode = "runtime-loopback";
    const answer = await readResult("xynapse.runtimePrompt", {
      prompt: "Give only a short description of the current task.",
      modelTitle: model.title,
      provider: "openai",
      permissionMode: "read-only",
    });
    assert.equal(
      summary.requests.length,
      callsBefore + 1,
      "Expected one runtime request",
    );
    assert.ok(
      answer.startsWith("Xynapse Core response") &&
        answer.includes("Runtime fixture answer"),
      "No final answer in the palette response tab",
    );
    marker("runtime-prompt");
    const folder = config.modelsByRole.chat.find(
      (x) => x.title === "Folder fixture",
    );
    assert.ok(process.env.YANDEX_API_KEY?.startsWith("test-fixture-env-"));
    assert.ok(
      folder &&
        folder.apiBase?.replace(/\/+$/, "") ===
          "http://127.0.0.1:" + process.env.BVC_TEST_PORT + "/yandex/v1",
      "Expected an isolated folder endpoint",
    );
    const browser = JSON.stringify(
      (await configHandler.getSerializedConfig()).config,
    );
    assert.ok(
      browser?.includes("Folder fixture") &&
        !browser.includes(process.env.YANDEX_API_KEY) &&
        !browser.includes("fake-test-value") &&
        !(fullId ? browser.replaceAll(targetModel, "") : browser).includes(
          "bvc-fixture-folder",
        ),
      "Unexpected browser configuration",
    );
    marker("folder-profile");
    mode = "folder-continue";
    let response = "";
    for await (const part of folder.streamChat(
      [{ role: "user", content: "Check the configured folder." }],
      new AbortController().signal,
      {},
    )) {
      if (typeof part.content === "string") response += part.content;
    }
    const check = () => {
      assert.equal(folderChecks.length, mode === "folder-continue" ? 1 : 2);
      for (const [label, passed] of Object.entries(folderChecks.at(-1)))
        assert.ok(passed, "Incorrect folder request field " + label);
    };
    check();
    assert.ok(response.includes("Folder fixture answer"));
    marker(mode);
    mode = "folder-runtime";
    const folderReply = await readResult("xynapse.runtimePrompt", {
      prompt: "Check the configured folder.",
      modelTitle: folder.title,
      provider: "yandex_gpt",
      permissionMode: "read-only",
    });
    check();
    assert.ok(folderReply.includes("Folder fixture answer"));
    assert.deepEqual(fs.readFileSync(expected), previous);
    assert.ok(!previous.toString().includes(process.env.YANDEX_API_KEY));
    marker(mode);
    summary.ok = true;
    write();
  } catch (e) {
    summary.error = String(e?.message).slice(0, 320);
    write();
    throw e;
  } finally {
    mock.closeAllConnections();
    mock.close();
  }
};
