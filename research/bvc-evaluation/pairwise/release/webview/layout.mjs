// Sample the rendered sidebar in CSS pixels. These are diagnostics, including
// deliberately tight widths. A scroll position can expose the caption while
// hiding the right-hand arrow under a floating close button.
function inspect() {
  const get = label => document.querySelector('[aria-label="' + label + '"]');
  const budget = get("Planning Budget");
  const box = budget.parentElement.parentElement;
  const dialog = box.querySelector("h2") ? box : box.parentElement;
  const panel = dialog.parentElement;
  const buttons = [...dialog.querySelectorAll("button")];
  const run = buttons.find(b => b.innerText === "Run");
  const fix = [...box.querySelectorAll("label")].find(x =>
    x.textContent.includes("Fix shifted plan headings")).querySelector("input");
  const fields = [get("Task to Plan"), budget, get("Call limit"),
    get("Comparison schedule"), fix, ...box.querySelectorAll("select[aria-label^='Model for']"), run];
  const sameRow = Math.abs(get("Call limit").getBoundingClientRect().top -
    get("Comparison schedule").getBoundingClientRect().top) < 1;
  const meter = document.createElement("canvas").getContext("2d");
  const hidden = [], tight = [], coveredAtTop = [];
  const viewport = box.getBoundingClientRect();
  const close = [...panel.querySelectorAll("button")].find(b => !dialog.contains(b));
  const rect = close?.getBoundingClientRect();
  if (!close || !run || fields.length !== 10) throw Error("Unexpected dialog layout");
  for (const field of fields) {
    const name = field.getAttribute("aria-label") || (field === fix ? "Fix" : "Run");
    field.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    const pos = field.getBoundingClientRect();
    const cx = pos.left + pos.width / 2, cy = pos.top + pos.height / 2;
    if (!field.contains(document.elementFromPoint(cx, cy)) ||
        pos.left < 0 || pos.right > innerWidth || pos.top < 0 || pos.bottom > innerHeight)
      hidden.push(name);
    if (field.tagName !== "SELECT") continue;
    const style = getComputedStyle(field);
    meter.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
    const width = meter.measureText(field.selectedOptions[0].textContent).width;
    // Reserve 20px for the native dropdown arrow in addition to CSS padding.
    if (width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 20 >
        field.clientWidth) tight.push(name);
    if (rect && box.scrollHeight > box.clientHeight) {
      // Deliberately align the control and the close button, if scroll permits.
      const top = Math.max(viewport.top + pos.height/2, rect.top + rect.height/2);
      box.scrollTop += cy - top;
      const target = field.getBoundingClientRect();
      const hit = document.elementFromPoint(target.right - 10, target.top + target.height / 2);
      if (close.contains(hit)) coveredAtTop.push(name);
    }
  }
  box.scrollTop = 0;
  return { width: innerWidth, height: innerHeight, panel: Math.round(viewport.width),
    overflow: Math.max(box.scrollWidth - box.clientWidth, document.body.scrollWidth - innerWidth),
    verticalScroll: box.scrollHeight - box.clientHeight, sameRow, hidden, tight, coveredAtTop };
}

export async function layout(page) {
  const rows = [];
  try {
    await page.getByLabel("Task to Plan").fill("Offline layout check");
    await page.getByLabel("Planning Budget").selectOption("pairwise");
    await page.getByLabel("Call limit").selectOption("12");
    await page.getByLabel("Comparison schedule").selectOption("known");
    const fix = page.getByRole("checkbox", { name: /Fix shifted plan headings/ });
    await fix.check();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    for (const [width, height] of [
      [240,560], [260,560], [280,560], [300,560], [320,560], [340,560],
      [360,560], [400,560], [420,760], [480,760], [520,960],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
        requestAnimationFrame(() => resolve()))));
      const row = await page.evaluate(inspect);
      rows.push(row);
      console.log("VIEW", JSON.stringify(row));
      if ([240, 280, 320, 360, 420, 520].includes(width)) {
        await fix.evaluate(field => field.scrollIntoView({ block: "center" }));
        await page.screenshot({path: "view-" + width + ".png"});
      }
    }
  } finally { await page.close(); }
  return rows;
}
