// Usage: node test-demo.mjs path-to-playwright-project file.html path-to-screenshots
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const { chromium } = createRequire(resolve(process.argv[2], "package.json"))(
  "playwright",
);
const url = pathToFileURL(resolve(process.argv[3])).href,
  shots = resolve(process.argv[4]);
const data = JSON.parse(
  readFileSync(
    new URL(
      "../../../../plugins/continue-main/gui/src/components/architecture/study.record.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
mkdirSync(shots, { recursive: true });
const errors = [];
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({
    offline: true,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(4000);
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text().slice(0, 200));
  });
  page.on("request", (r) => {
    if (r.url() !== url) errors.push("external request " + r.resourceType());
  });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const marker = page.locator(".xy-saving-head b"),
    picked = page.locator(".xy-score[data-leader=true] .xy-letter");
  const noClip = async () =>
    assert.deepEqual(
      await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll(
            ".guide,.presentation,#replay,.arch-scroll,.xy-saving,.xy-playline,.xy-case,.xy-score,.results",
          ),
        ]
          .filter(
            (el) => el.clientWidth > 0 && el.scrollWidth - el.clientWidth > 2,
          )
          .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
      ),
      [],
    );
  const snap = async (name) => {
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: resolve(shots, name + ".png"),
      fullPage: true,
      animations: "disabled",
    });
  };
  for (const [width, height] of [
    [1320, 1000],
    [1024, 768],
    [905, 790],
    [740, 860],
    [375, 800],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    assert.deepEqual(errors, []);
    await btn("Проверить все 12").waitFor();
    assert.equal(await marker.innerText(), "5");
    assert.equal(await picked.innerText(), "B");
    await noClip();
    await snap("demo-" + width);
    await btn("Светлая тема").click();
    await btn("Как читать результаты").click();
    await noClip();
    await page.getByText("Лицензии и авторство").click();
    const licenses = await page.locator(".credits pre").innerText();
    for (const text of [
      "Apache License",
      "Xynapse IDE",
      "Tailwind Labs",
      "React",
      "Xynapse BVC",
    ])
      assert(licenses.toLowerCase().includes(text.toLowerCase()));
    await noClip();
    await page.getByText("Лицензии и авторство").click();
    await btn("Свернуть пояснение").click();
    await btn("Все 16 задач").click();
    assert.equal(await marker.innerText(), "76");
    assert.equal(await page.locator(".xy-rows button").count(), 16);
    await noClip();
    if (width === 1320 || width === 375) await snap("summary-" + width);
    await page.getByLabel("Модель в тесте").selectOption("0");
    assert.equal(await marker.innerText(), "93");
    await page.locator(".xy-rows button").last().click();
    assert.equal(await picked.innerText(), "B");
    await btn("Проверить все 12").click();
    assert.equal(await picked.innerText(), "B");
    await btn("Тёмная тема").click();
    await noClip();
    console.log("Responsive", width);
  }
  await page.setViewportSize({ width: 1320, height: 1000 });
  await page.goto(url);
  let states = 0,
    checks = 0;
  for (const [model, stats] of data.models.entries()) {
    await page.getByLabel("Модель в тесте").selectOption(String(model));
    for (const [i, run] of stats.cases.entries()) {
      await page.getByLabel("Сценарий").selectOption(String(i));
      const winner = String.fromCharCode(65 + run.winner);
      assert.equal(await marker.innerText(), String(run.used));
      assert.equal(await picked.innerText(), winner);
      await btn("По шагам").click();
      const step = page.getByLabel("Шаг сравнения");
      for (let j = 0; j <= run.used; j++) {
        assert.equal(await step.inputValue(), String(j));
        assert.equal(await picked.count(), Number(j === run.used));
        const lo = Array(data.tasks[i].options.length).fill(0);
        const hi = lo.map(() => 4 * (lo.length - 1));
        for (const v of run.votes.slice(0, j)) {
          const left = { A: 2, TIE: 1, B: 0 }[v.verdict];
          lo[v.left] += left;
          hi[v.right] -= left;
          lo[v.right] += 2 - left;
          hi[v.left] -= 2 - left;
        }
        assert.deepEqual(
          await page.locator(".xy-score > b").allTextContents(),
          lo.map((x, k) => (x === hi[k] ? String(x) : x + "–" + hi[k])),
        );
        states++;
        if (j < run.used) await step.press("ArrowRight");
      }
      if (run.used < run.votes.length) {
        await btn("Проверить все " + run.votes.length).click();
        assert.equal(await picked.innerText(), winner);
        await page.getByText(/Все ответы проверены/).waitFor();
        await btn("К остановке BVC").click();
        checks++;
      }
      assert.equal(await page.locator(".xy-log").count(), run.votes.length);
      await noClip();
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    "Both models, 32 recorded cases,",
    states,
    "prefixes,",
    checks,
    "early stops, no external requests",
  );
} finally {
  await browser.close();
}
