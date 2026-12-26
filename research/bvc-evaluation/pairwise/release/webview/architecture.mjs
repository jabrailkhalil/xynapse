// Run from a fresh scratch directory with a local Playwright installation
// and a trusted extracted GUI. No provider, editor profile or workspace needed.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setupHost } from "./host.mjs";
const extensionVersion = "1.1.5";
const root = resolve(process.argv[3]);
const port = process.argv[4] && Number(process.argv[4]);
if (port !== undefined)
  assert(Number.isInteger(port) && port > 1023 && port <= 65535);
const exampleFile = readFileSync(
  new URL("../../../../../docs/Xynapse-streams.bvc.json", import.meta.url),
);
const { chromium } = createRequire(resolve(process.argv[2], "package.json"))(
  "playwright",
);
const base64 = (file) => readFileSync(resolve(root, file)).toString("base64");
const modules = {
  "./XCircleIcon.js":
    "data:text/javascript;base64," + base64("assets/XCircleIcon.js"),
  "./pairwise.js":
    "data:text/javascript;base64," + base64("assets/pairwise.js"),
};
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'">
  <script type="importmap">${JSON.stringify({ imports: modules })}</script>
  </head><body><div id="root"></div></body></html>`;
writeFileSync("shell.html", html, { flag: "wx" });
const url = pathToFileURL(resolve("shell.html")).href;
const js = readFileSync(resolve(root, "assets/index.js"), "utf8");
const css = readFileSync(resolve(root, "assets/index.css"), "utf8").replace(
  /url\(\/fonts\/[^/]+\/(InterDisplay-Light|JetBrainsMono-Light)\.woff2\)/g,
  (_, face) =>
    "url(data:font/woff2;base64," +
    base64(
      "fonts/" +
        (face.startsWith("Inter") ? "Inter" : "JetBrainsMono") +
        "/" +
        face +
        ".woff2",
    ) +
    ")",
);
const browser = await chromium.launch({
  headless: true,
  args: [
    "--disable-gpu",
    "--disable-background-networking",
    "--disable-extensions",
    "--disable-sync",
    "--no-first-run",
    "--disable-component-update",
    "--host-resolver-rules=MAP * ~NOTFOUND",
  ],
});
const failures = [];
async function boot(width, height, preview, live = false, mode = "plan") {
  const page = await browser.newPage({
    offline: true,
    serviceWorkers: "block",
    acceptDownloads: false,
    viewport: { width, height },
    locale: "en-US",
  });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (err) => failures.push(err.message.slice(0, 200)));
  page.on("console", (msg) => {
    if (msg.type() === "error") failures.push(msg.text().slice(0, 200));
  });
  page.on("request", (r) => {
    if (r.url() !== url) failures.push("Non-fixture request");
  });
  await page.route("**/*", (route) =>
    route.request().url() === url ? route.continue() : route.abort(),
  );
  await page.goto(url);
  await page.addStyleTag({ content: css });
  await page.evaluate(setupHost, {
    preview,
    extensionVersion,
    noFolder: mode === "folder",
    onboarding: mode === "onboarding" || mode === "empty",
    emptyProfile: mode === "empty",
    noPlanner: mode === "custom",
  });
  if (live) {
    // Optional real inference, with the same isolated host and fixed synthetic task.
    // Only the Node test driver can reach the explicitly supplied loopback port.
    page.setDefaultTimeout(75000);
    let count = 0;
    await page.exposeFunction(
      "localCompletion",
      async ({ messages, completionOptions }) => {
        // One draft, one critic, up to 4 × 3 directed comparisons, one revision.
        assert(++count <= 15);
        assert.equal(messages.length, 2);
        assert.equal(completionOptions.tools, undefined);
        assert(completionOptions.maxTokens <= 2304);
        const response = await fetch(
          "http://127.0.0.1:" + port + "/v1/chat/completions",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            redirect: "error",
            signal: AbortSignal.timeout(60000),
            body: JSON.stringify({
              messages,
              max_tokens: completionOptions.maxTokens,
              temperature: 0,
              seed: 127,
              stream: false,
            }),
          },
        );
        assert(response.ok);
        const { choices } = await response.json();
        const content = choices[0].message.content;
        console.log(
          "loopback",
          count,
          choices[0].finish_reason,
          content.length,
        );
        return content;
      },
    );
  }
  await page.evaluate(() => {
    const post = window.vscode.postMessage;
    window.vscode.postMessage = (packet) => {
      const { messageId, messageType, data } = packet;
      if (messageType !== "llm/streamChat") return post(packet);
      window.outbox.push(structuredClone({ messageType, data }));
      const reply = (content, done) =>
        window.dispatchEvent(
          new MessageEvent("message", {
            data: {
              messageId,
              messageType,
              data: { status: "success", done, content },
            },
          }),
        );
      queueMicrotask(async () => {
        const answer = window.localCompletion
          ? await window.localCompletion(data)
          : "A";
        for (let i = 0; i < answer.length; i += 160)
          reply(
            { role: "assistant", content: answer.slice(i, i + 160) },
            false,
          );
        reply(undefined, true);
      });
    };
  });
  await page.addScriptTag({ type: "module", content: js });
  if (mode === "plan") {
    await page.locator('button[aria-label="BVC · Планирование"]').click();
  }
  return page;
}

async function checkWelcome(mode, width, height, light) {
  const page = await boot(width, height, false, false, mode);
  const label = mode + "-" + width + (light ? "-paper" : "-dark");
  if (light)
    await page.evaluate(() => {
      document.body.classList.add("vscode-light");
      document.body.style.backgroundColor = "#fff";
      const style = document.documentElement.style;
      style.setProperty("--vscode-editor-background", "#fff");
      style.setProperty("--vscode-editor-foreground", "#162633");
      style.setProperty("--vscode-sideBar-background", "#f5f7fb");
    });
  const button = (name) => page.getByRole("button", { name });
  const snap = async (name) => {
    await page.mouse.move(0, 0);
    await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.effect.getTiming().iterations !== Infinity)
        .forEach((a) => a.finish()),
    );
    await page.screenshot({
      path: label + "-" + name + ".png",
      animations: "disabled",
    });
  };
  await button(/Как работает BVC/).waitFor();
  await snap("welcome");
  await button(/Как работает BVC/).click();
  const dialog = page.getByRole("dialog", { name: "Демонстрация BVC" });
  const demo = (name) => dialog.getByRole("button", { name });
  const marker = dialog.locator(".xy-saving-head b");
  const noClip = async () =>
    assert.ok(
      await dialog.evaluate((el) =>
        [
          el,
          el.querySelector(".arch-scroll"),
          ...el.querySelectorAll(".xy-ticks,.xy-playline,.xy-case,.xy-saving"),
        ].every((e) => e.scrollWidth - e.clientWidth < 2),
      ),
    );
  await demo("Проверить все 12").waitFor();
  assert.equal(await marker.innerText(), "5");
  await noClip();
  await snap("demo");
  await demo("По шагам").click();
  assert.equal(await dialog.getByLabel("Шаг сравнения").inputValue(), "0");
  assert.equal(await dialog.locator(".xy-score[data-leader=true]").count(), 0);
  for (let i = 1; i <= 5; i++) {
    await demo("Следующий шаг").click();
    assert.equal(
      await dialog.getByLabel("Шаг сравнения").inputValue(),
      String(i),
    );
    assert.equal(
      await dialog.locator(".xy-score[data-leader=true]").count(),
      Number(i === 5),
    );
  }
  const picked = dialog.locator(".xy-score[data-leader=true] .xy-letter");
  assert.equal(await picked.innerText(), "B");
  await demo("Проверить все 12").click();
  assert.equal(await picked.innerText(), "B");
  await dialog.getByText(/Все ответы проверены/).waitFor();
  await demo("Все 16 задач").click();
  assert.equal(await marker.innerText(), "76");
  assert.equal(await dialog.locator(".xy-rows button").count(), 16);
  assert.ok(
    await dialog
      .locator(".xy-ticks i")
      .first()
      .evaluate((el) => el.clientWidth > 40),
  );
  await noClip();
  await snap("totals");
  await dialog.getByLabel("Модель в тесте").selectOption("0");
  assert.equal(await marker.innerText(), "93");
  await dialog.locator(".xy-rows button").last().click();
  assert.equal(await marker.innerText(), "5");
  assert.equal(await picked.innerText(), "B");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  if (mode === "home") {
    await button(/Спланировать задачу/).click();
    await page.getByLabel("Задача для планирования").fill("Текущий черновик");
    await page.locator(".arch-modal .xy-try").click();
    await dialog.waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(
      await page.getByLabel("Задача для планирования").inputValue(),
      "Текущий черновик",
    );
    await button("Пример без запросов").click();
    await page.locator(".xy-links path").first().waitFor({ state: "attached" });
    assert.equal(await page.locator(".xy-links path").count(), 4);
    await button("Проверки").click();
    assert.equal(await page.locator(".xy-node-test").count(), 4);
    const description = await page
      .getByRole("button", { name: /^Этап 4 / })
      .evaluate((button) =>
        button
          .getAttribute("aria-describedby")
          .split(" ")
          .map((id) => document.getElementById(id).textContent),
      );
    assert.equal(description.length, 3);
    assert.equal(description[1], "После 2, 3");
    assert(description.every((part) => part.trim()));
    await button("Перейти к вариантам").click();
    assert(
      await page
        .locator(".xy-decision")
        .evaluate((e) => e === document.activeElement),
    );
    await button("Закрыть план").click();
    await button(/Вернуться к плану/).waitFor();
  } else if (mode === "folder") {
    await button(/Открыть папку/).click();
    assert.equal(
      await page.evaluate(
        () =>
          window.outbox.filter((m) => m.messageType === "openFolder").length,
      ),
      1,
    );
  } else if (mode === "custom") {
    assert.equal(await button(/Спланировать задачу/).count(), 0);
    assert.equal(await button("BVC · Планирование").count(), 0);
  } else {
    await page.getByTestId("onboarding-card").waitFor();
  }
  assert.equal(
    await page.evaluate(
      () =>
        window.outbox.filter((m) => m.messageType === "llm/streamChat").length,
    ),
    0,
  );
  console.log("Welcome/demo OK", label);
  await page.close();
}

// A new local profile has no provider, model or slash commands. Check the
// actual onboarding path, including keyboard navigation and manual editing.
async function checkOffline(width, height, theme) {
  const page = await boot(width, height, false, false, "empty");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate((theme) => {
    const light = theme.includes("light");
    document.body.classList.add("vscode-" + theme);
    const background = light ? "#ffffff" : "#101214";
    const foreground = light ? "#162633" : "#f1f3f5";
    document.body.style.backgroundColor = background;
    for (const [key, value] of Object.entries({
      "editor-background": background,
      "editor-foreground": foreground,
      "input-background": background,
      "input-foreground": foreground,
      "sideBar-background": background,
      "textLink-foreground": light ? "#0051a1" : "#57d8ff",
      contrastBorder: foreground,
      foreground,
    })) {
      document.documentElement.style.setProperty("--vscode-" + key, value);
    }
  }, theme);
  const label = "offline-" + theme + "-" + width;
  const button = (name) => page.getByRole("button", { name });
  const snap = async (name) => {
    const problems = await page.evaluate(() => {
      const dialog = document.querySelector("dialog[open]");
      const parts = dialog
        ? [dialog, ...dialog.querySelectorAll("header,footer,.arch-scroll,.arch-lanes,.xy-decision")]
        : [...document.querySelectorAll(".xy-start,.xy-quick,.xy-route")];
      return parts.filter((el) => el.scrollWidth - el.clientWidth > 1)
        .map((el) => el.className || el.tagName);
    });
    assert.deepEqual(problems, [], label + " " + name + " " + problems);
    await page.screenshot({ path: label + "-" + name + ".png", animations: "disabled" });
  };
  await page.getByTestId("onboarding-card").waitFor();
  const launch = button(/Спланировать задачу/);
  await launch.waitFor();
  const box = await launch.boundingBox();
  assert(box && box.y >= 0 && box.y + box.height <= height);
  await snap("start");
  await launch.focus();
  await page.keyboard.press("Enter");
  await button("Пример без запросов").waitFor();
  await snap("brief");
  await button("Пример без запросов").click();
  await button("Перейти к вариантам").click();
  assert(await button("Сравнить в BVC").isDisabled());
  await page.getByRole("radio").first().check();
  await snap("choice");
  await button("Проверить план").click();
  assert(await button("Вставить в чат").isDisabled());
  await button("1. Задача").click();
  await page.getByLabel("Задача для планирования").fill("Локальная карта");
  await button("Составить вручную").click();
  await snap("manual");
  assert.equal(await page.getByRole("textbox", { name: "Цель" }).inputValue(), "Локальная карта");
  await page.keyboard.press("Escape");
  await button(/Вернуться к плану/).click();
  assert.equal(await page.getByRole("textbox", { name: "Цель" }).inputValue(), "Локальная карта");
  assert.equal(await page.evaluate(() =>
    window.outbox.filter((m) => m.messageType === "llm/streamChat").length), 0);
  await page.close();
  console.log("Offline planner OK", label);
}

try {
  for (const args of [
    [280, 540, "high-contrast"],
    [320, 560, "light"],
    [420, 780, "high-contrast-light"],
    [540, 920, "dark"],
  ]) {
    await checkOffline(...args);
  }
  for (const args of [
    ["home", 320, 560, true],
    ["home", 480, 910, false],
    ["home", 640, 1080, true],
    ["folder", 470, 760, false],
    ["onboarding", 480, 860, false],
    ["custom", 420, 820, false],
  ]) {
    await checkWelcome(...args);
  }
  for (const [width, height] of [
    [320, 560],
    [480, 860],
    [640, 1100],
  ]) {
    const page = await boot(width, height, false);
    const dialog = page.locator("dialog[open]");
    const button = (name) => dialog.getByRole("button", { name });
    const calls = () =>
      page.evaluate(() =>
        window.outbox.filter((m) => m.messageType === "llm/streamChat"),
      );
    const snapshot = async (name) => {
      await page.screenshot({
        path: "plan-" + width + "-" + name + ".png",
        animations: "disabled",
      });
      const overflow = await dialog.evaluate((el) =>
        [el, el.querySelector(".arch-scroll")].map(
          (e) => e.scrollWidth - e.clientWidth,
        ),
      );
      assert.ok(
        overflow.every((n) => n < 2),
        JSON.stringify({ name, width, overflow }),
      );
    };
    await snapshot("start");
    await button("Пример без запросов").click();
    await snapshot("map");
    assert.equal((await calls()).length, 0);
    assert.ok(await button("Проверить план").isDisabled());
    await button("Сравнить в BVC").click();
    await button("Выбрать победителя").waitFor();
    await snapshot("vote");
    const requests = await calls();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].data.completionOptions.tools, undefined);
    await button("Выбрать победителя").click();
    await dialog.getByText("Сохранить карту для продолжения").click();
    await button("Открыть JSON в редакторе").click();
    await dialog.getByText(/В открытой вкладке/).waitFor();
    const saved = await page.evaluate(
      () =>
        window.outbox.find((m) => m.messageType === "showVirtualFile")?.data,
    );
    assert.equal(saved.name, "BVC-plan.json");
    const data = JSON.parse(saved.content);
    assert.equal(data.selected, 0);
    assert.equal(data.vote, undefined);
    assert.equal(data.approved, undefined);
    await button("1. Задача").click();
    await button("Очистить план").click();
    const upload = dialog.locator('input[type="file"]');
    await upload.setInputFiles({
      name: saved.name,
      mimeType: "application/json",
      buffer: Buffer.from("{"),
    });
    await dialog.getByRole("alert").waitFor();
    await upload.setInputFiles({
      name: saved.name,
      mimeType: "application/json",
      buffer: Buffer.from(saved.content),
    });
    await dialog.getByText(/Карта открыта локально/).waitFor();
    assert.equal(await dialog.getByRole("radio").first().isChecked(), true);
    assert.equal((await calls()).length, 1);
    await button("Проверить план").click();
    await snapshot("preview");
    const preview = await dialog.locator("pre").textContent();
    assert.ok(await button("Вставить в чат").isDisabled());
    await dialog.getByLabel("Я проверил план").check();
    await button("Вставить в чат").click();
    await dialog.waitFor({ state: "hidden" });
    const editor = page.locator(".ProseMirror").first();
    const text = await editor.innerText();
    assert.match(text, /# План BVC/);
    assert.equal(
      text.replace(/\n+/g, "\n").trim(),
      preview.replace(/\n+/g, "\n").trim(),
    );
    assert.match(text, /Адаптер внутри IDE/);
    assert.doesNotMatch(text, /Локальный шлюз/);
    assert.equal((await calls()).length, 1);
    await page.locator('button[aria-label="BVC · Планирование"]').click();
    await button("1. Задача").click();
    await upload.setInputFiles({
      name: "Xynapse-streams.bvc.json",
      mimeType: "application/json",
      buffer: exampleFile,
    });
    await dialog.getByText(/Карта открыта локально/).waitFor();
    assert.equal(await dialog.locator(".arch-node").count(), 6);
    await snapshot("streams");
    assert.ok(await button("Проверить план").isDisabled());
    assert.equal((await calls()).length, 1);
    console.log("Planner OK at", width);
    await page.close();
  }
  if (port) {
    const page = await boot(600, 930, false, true);
    const dialog = page.locator("dialog[open]");
    const button = (name) => dialog.getByRole("button", { name });
    const count = () =>
      page.evaluate(
        () =>
          window.outbox.filter((m) => m.messageType === "llm/streamChat")
            .length,
      );
    await dialog
      .getByLabel("Задача для планирования")
      .fill(
        "Добавить в Xynapse нового провайдера моделей с потоковыми ответами и отменой.",
      );
    await button("Построить карту").click();
    await dialog.getByText("Версия 1").waitFor();
    assert.equal(await count(), 1);
    const options = await dialog.getByRole("radio").count();
    const steps = await dialog.locator(".arch-node").count();
    assert(options >= 2 && options <= 4);
    const cap = options * (options - 1);
    assert.equal(
      await dialog.getByLabel(/Лимит сравнений/).inputValue(),
      String(cap),
    );
    await button("Критик").click();
    await button("Убрать").waitFor();
    await dialog
      .getByLabel(/Уточнения для сравнения/)
      .fill("Обеспечить откат без изменения текущего профиля");
    await button("Сравнить в BVC").click();
    await dialog.locator(".arch-verdict").waitFor();
    const ballots = (await count()) - 2;
    assert(ballots > 0 && ballots <= cap);
    const hasWinner = await button("Выбрать победителя").isVisible();
    if (hasWinner) await button("Выбрать победителя").click();
    else await dialog.getByRole("radio").first().check();
    // Letter badges are positional. A retained solution may move from B to A.
    // Read the underlying fields, which are also used by the Markdown exporter.
    const chosen = dialog.locator(".arch-option[data-chosen=true]");
    const choice = await chosen.locator("details textarea").nth(0).inputValue();
    const tradeoff = await chosen
      .locator("details textarea")
      .nth(1)
      .inputValue();
    assert(choice.trim() && tradeoff.trim());
    await page.screenshot({ path: "loopback-choice.png" });
    await button("Пересобрать").click();
    await dialog.getByText("Версия 2").waitFor();
    assert.equal(await dialog.getByRole("radio").count(), 1);
    assert.equal(
      await chosen.locator("details textarea").nth(0).inputValue(),
      choice,
    );
    assert.equal(
      await chosen.locator("details textarea").nth(1).inputValue(),
      tradeoff,
    );
    await button("Проверить план").click();
    const preview = await dialog.locator("pre").textContent();
    assert(preview.includes(choice));
    assert(preview.includes(tradeoff));
    assert(await button("Вставить в чат").isDisabled());
    await dialog.getByLabel("Я проверил план").check();
    await button("Вставить в чат").click();
    await dialog.waitFor({ state: "hidden" });
    assert(
      (await page.locator(".ProseMirror").first().innerText()).includes(choice),
    );
    assert.equal(await count(), ballots + 3);
    const report = {
      steps,
      options,
      ballots,
      hasWinner,
      choice,
      total: await count(),
    };
    writeFileSync("loopback-report.json", JSON.stringify(report, null, 2));
    writeFileSync("loopback-preview.md", preview);
    console.log("Loopback complete", JSON.stringify(report));
    await page.close();
  }
} finally {
  await browser.close();
  if (failures.length) console.log(failures.slice(0, 4));
}
assert.deepEqual(failures, []);
