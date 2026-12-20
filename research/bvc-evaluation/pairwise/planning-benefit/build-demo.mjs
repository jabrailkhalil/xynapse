// Usage: node build-demo.mjs output.html
// Reuse the production UI. Everything, including dependency notices, is in one file.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const dest = process.argv[2];
assert(dest && dest.endsWith(".html"), "Specify an output .html file");
const gui = new URL("../../../../plugins/continue-main/gui/", import.meta.url);
const script = (path) => fileURLToPath(new URL(path, import.meta.url));
const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
execFileSync(process.execPath, [script("sync-demo.mjs"), "--check"], {
  stdio: "inherit",
});
const { buildSync } = createRequire(new URL("package.json", gui))("esbuild");
const bundle = buildSync({
  absWorkingDir: fileURLToPath(gui),
  stdin: {
    contents: read(script("demo.tsx")),
    loader: "tsx",
    sourcefile: "demo.tsx",
    resolveDir: fileURLToPath(new URL("src/components/architecture/", gui)),
  },
  bundle: true,
  jsx: "automatic",
  platform: "browser",
  target: "es2020",
  format: "iife",
  write: false,
  outdir: "standalone",
  charset: "utf8",
  minify: true,
  metafile: true,
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' },
});
const scripts = bundle.outputFiles.filter((f) => f.path.endsWith(".js"));
const styles = bundle.outputFiles.filter((f) => f.path.endsWith(".css"));
assert.equal(bundle.outputFiles.length, 2);
assert.equal(scripts.length, 1);
assert.equal(styles.length, 1);
const js = scripts[0].text.replace(/<\/script/gi, "<\\/script");
const css = styles[0].text + "\n" + read(script("demo.css"));
assert(!/<\/style/i.test(css));
const deps = new Set();
for (const module of Object.keys(bundle.metafile.inputs)) {
  if (!module.startsWith("node_modules/")) continue;
  const pkg = module.replace("node_modules/", "").split("/");
  deps.add(pkg[0].startsWith("@") ? pkg.slice(0, 2).join("/") : pkg[0]);
}
assert.deepEqual([...deps].sort(), [
  "@heroicons/react",
  "react",
  "react-dom",
  "scheduler",
]);
const notices = [...deps].sort().map((pkg) => {
  const dir = new URL("node_modules/" + pkg + "/", gui);
  const { version } = JSON.parse(read(new URL("package.json", dir)));
  return pkg + " " + version + "\n" + read(new URL("LICENSE", dir));
});
notices.unshift(
  "Xynapse BVC standalone replay, version 1.1.4. The interactive display uses components from Xynapse Assistant, a modified version of Continue. The repository notice below also covers parts of the full application that are not embedded in this HTML file.",
  read(new URL("../../../NOTICE", gui)),
  read(new URL("../../../LICENSE", gui)),
  read(new URL("../packages/bvc/NOTICE", gui)),
  read(new URL("../LICENSE", gui)),
);
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const digest = createHash("sha256").update(js).digest("base64");
const html = [
  '<!doctype html><html lang="ru"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'sha256-" +
    digest +
    "'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">",
  "<title>Xynapse · Как работает план BVC</title>",
  "<style>" + css + "</style></head><body>",
  '<div id="app"></div><noscript>Для показа записи включите JavaScript в браузере.</noscript>',
  '<aside hidden id="notices" aria-label="Third-party notices"><pre>' +
    escape(notices.join("\n\n")) +
    "</pre></aside>",
  "<script>" + js + "</script></body></html>\n",
].join("\n");
assert(!/(?:file:\/\/|[a-z]:[\\/]users[\\/]|sourceMappingURL)/i.test(html));
writeFileSync(resolve(dest), html);
console.log(
  "Standalone BVC demo",
  Buffer.byteLength(html),
  "bytes",
  createHash("sha256").update(html).digest("hex"),
);
