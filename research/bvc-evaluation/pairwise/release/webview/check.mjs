import { layout } from "./layout.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setupHost } from "./host.mjs";
import { receive } from "./core.mjs";

const started = new Date();
const [extensionVersion, vsixSha256] = process.argv.slice(3);
assert(["1.1.1", "1.1.2"].includes(extensionVersion));
const updated = extensionVersion === "1.1.2";
const { chromium } = createRequire(resolve(process.argv[2], "package.json"))("playwright");
const base64 = file => readFileSync(file).toString("base64");
const modules = { "./XCircleIcon.js": "data:text/javascript;base64," + base64("XCircleIcon.js") };
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'">
  <script type="importmap">${JSON.stringify({ imports: modules })}</script>
  </head><body><div id="root"></div></body></html>`;
writeFileSync("shell.html", html, { flag: "wx" });
const url = pathToFileURL(resolve("shell.html")).href;
const js = readFileSync("index.js", "utf8");
const css = readFileSync("index.css", "utf8").replace(
  /url\(\/fonts\/[^/]+\/(InterDisplay-Light|JetBrainsMono-Light)\.woff2\)/g,
  (_, face) => "url(data:font/woff2;base64," + base64(face + ".woff2") + ")",
);
const browser = await chromium.launch({ headless: true, args: [
  "--disable-gpu", "--disable-background-networking", "--disable-extensions",
  "--disable-sync", "--no-first-run", "--disable-component-update",
  "--host-resolver-rules=MAP * ~NOTFOUND",
] });
const failures = [];
async function boot(width, height, preview) {
  const page = await browser.newPage({ offline: true, serviceWorkers: "block",
    acceptDownloads: false, viewport: { width, height }, locale: "en-US" });
  page.setDefaultTimeout(5000);
  page.on("pageerror", err => failures.push(err.message.slice(0, 200)));
  page.on("console", msg => {
    if (msg.type() === "error") failures.push(msg.text().slice(0, 200));
  });
  page.on("request", r => { if (r.url() !== url) failures.push("Non-fixture request"); });
  await page.route("**/*", route => route.request().url() === url ? route.continue() : route.abort());
  await page.goto(url);
  await page.addStyleTag({ content: css });
  await page.evaluate(setupHost, { preview, extensionVersion });
  await page.addScriptTag({ type: "module", content: js });
  await page.locator('button[aria-label="BVC"]').click();
  return page;
}

const scenarios = [
  { id: "four", n: 4, limit: 12, objective: "known", repair: true, alternate: true },
  { id: "three", n: 3, limit: 7, objective: "known", shortcut: true },
  { id: "full", n: 4, limit: 16, objective: "known" },
  { id: "clamp", n: 3, limit: 9, objective: "known", repair: true },
  { id: "restore", n: 4, limit: 9, objective: "known" },
  { id: "minimum", n: 3, limit: 3, objective: "known", preview: true },
  { id: "guard", n: 4, limit: 8, objective: "guarded" },
  { id: "short", n: 3, limit: 6, objective: "prompt" },
  { id: "coverage", n: 4, limit: 9, objective: "coverage" },
  { id: "reset", n: 3, limit: 9, objective: "calls" },
  { id: "first", n: 3, limit: 1, mode: "first-valid", repair: true },
  { id: "council", n: 4, limit: 5, mode: "council" },
];

async function submit(s) {
  const { id, n, limit, objective, repair = false, preview = false, mode = "pairwise" } = s;
  const [width, height] = id === "three" ? [320, 560] : id === "four" ? [420, 760] : [480, 960];
  const page = await boot(width, height, preview);
  const label = name => page.getByLabel(name, { exact: true });
  const task = "Проверка " + id + ' <test> {"mode":"council"}';
  const run = page.getByRole("button", { name: "Run", exact: true });
  assert(await run.isDisabled());
  await label("Task to Plan").fill(task);
  const budget = label("Planning Budget"), cap = label("Call limit");
  const schedule = label("Comparison schedule");
  const fix = page.getByRole("checkbox", { name: /Fix shifted plan headings/ });
  if (updated) {
    for (const field of ["Task to Plan", "Planning Budget"]) {
      assert(await label(field).evaluate(el => el.labels.length === 1 && el.labels[0].control === el));
    }
  }
  await budget.selectOption("pairwise");
  assert.equal(await cap.inputValue(), "16");
  assert.equal(await schedule.inputValue(), "calls");
  assert.equal(await fix.isChecked(), false);
  assert(await schedule.locator("option[value=coverage]").evaluate(o => o.disabled));
  assert.equal(await schedule.locator("option[value=known]").textContent(), "Known limit");
  const resizing = id === "clamp" || id === "restore";
  if (resizing) {
    await cap.selectOption("12");
    await schedule.selectOption("known");
  }
  if (n === 3 || resizing) await label("Remove Tester").click();
  if (resizing) {
    assert.equal(await cap.inputValue(), "9");
    assert.equal(await schedule.inputValue(), "known");
    if (id === "restore") {
      await label("New role name").fill("Security");
      await label("Add role").click();
      assert.equal(await cap.inputValue(), "9");
    }
  }
  const names = ["Architect", "Developer", "Reviewer", id === "restore" ? "Security" : "Tester"];
  const roles = names.slice(0, n).map(name => ({
    name, modelTitle: s.alternate && name === "Reviewer" ? "Fixture B" : "Fixture A",
  }));
  if (s.alternate) await label("Model for Reviewer").selectOption("Fixture B");
  if (mode === "pairwise") {
    const limits = await cap.locator("option").evaluateAll(opts => opts.map(o => Number(o.value)));
    assert.deepEqual(limits, Array.from({ length: n*n - n + 1 }, (_, i) => n*n - i));
    if (id === "reset") {
      await cap.selectOption("7");
      await schedule.selectOption("coverage");
    }
    await cap.selectOption(String(limit));
    if (id === "reset") assert.equal(await schedule.inputValue(), "calls");
    if (!resizing) await schedule.selectOption(objective);
    assert.equal(await schedule.inputValue(), objective);
    assert.equal(await page.getByText(/Only a smaller pool can finish/).count(), Number(limit < 3*n-3));
    if (updated) {
      const expected = n + " proposals · " + (limit - n) + " of " + n*(n - 1) + " comparison slots";
      assert.equal(await page.getByText(expected, {exact:true}).count(), 1);
      const full = n*n;
      const hint = "For all pairs in both orders, allow " + full + " calls.";
      assert.equal(await page.getByText(hint).count(), Number(limit >= 3*n-3 && limit < full));
    }
    if (id === "minimum") assert(await label("New role name").isDisabled());
  } else {
    await schedule.selectOption("known");
    await fix.check();
    await budget.selectOption(mode === "council" ? "easy" : "first-valid");
    assert.equal(await schedule.count(), 0);
    if (mode === "first-valid") {
      assert.equal(await cap.inputValue(), String(n));
      await cap.selectOption("1");
    } else assert.equal(await fix.count(), 0);
  }
  if (repair) await fix.check();
  if (preview) assert.equal(await page.getByText("Save discussion", { exact: true }).count(), 0);
  if (id === "four" || id === "three") {
    await schedule.evaluate(el => el.scrollIntoView({ block: "center" }));
    await page.screenshot({path: id + "-known.png"});
  }
  if (s.shortcut) await label("Task to Plan").press("Control+Enter");
  else await run.click();
  await page.waitForFunction(() => window.outbox.some(x => x.messageType === "llm/streamChat"));
  const events = await page.evaluate(() => window.outbox.filter(x => x.messageType.startsWith("llm/")));
  const streams = events.filter(x => x.messageType === "llm/streamChat");
  assert.equal(streams.length, 1);
  const options = await receive(streams[0].data, { ...s, mode, task, roles });
  await page.close();
  assert.deepEqual(failures, []);
  console.log("PASS", id, roles.length, options.mode, limit, objective ?? "-", "fix", repair);
  return { id, roles, options };
}

try {
  const views = await layout(await boot(480, 960, false));
  writeFileSync("layout.json", JSON.stringify(views, null, 2) + "\n");
  assert.deepEqual(failures, []);
  const results = [];
  for (const scenario of scenarios) results.push(await submit(scenario));
  assert(views.every(v => !v.hidden.length && v.overflow <= 1));
  if (updated) assert(views.every(v => !v.coveredAtTop.length));
  const evidence = { extensionVersion, vsixSha256, chromium: browser.version(),
    started: started.toISOString(), finished: new Date().toISOString(), results, views };
  writeFileSync("result.json", JSON.stringify(evidence, null, 2) + "\n");
  console.log("PASS", extensionVersion, "scenarios", results.length, "viewports", views.length);
} finally {
  await browser.close();
}
