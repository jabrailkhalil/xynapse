/** Replay both bundles without writing dist, out, or caches in the checkout. */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const base = resolve(here, "../../../../../plugins/continue-main");
const gui = join(base, "gui");
const extension = join(base, "extensions/vscode");
const work = resolve(process.argv[2]);
mkdirSync(work, { recursive: true });
const portable = (p) => p.split(sep).join("/");
const digest = (data) => createHash("sha256").update(data).digest("hex");
function withinBase(path) {
  const file = portable(relative(base, path));
  if (file.startsWith("../") || file.includes(":"))
    throw new Error("Input outside the project");
  return file;
}

// Match scripts/esbuild.js --minify. Consume the build's existing timestamp
// and do not run its timestamp or metafile writing hooks.
const esbuild = createRequire(join(extension, "package.json"))("esbuild");
const bundle = await esbuild.build({
  absWorkingDir: extension,
  entryPoints: ["src/extension.ts"],
  alias: {
    core: resolve(extension, "../../core"),
    "@xynapse/config-yaml": resolve(extension, "../../packages/config-yaml/dist/index.js"),
  },
  bundle: true,
  outfile: "out/extension.js",
  external: ["vscode", "esbuild", "./xhr-sync-worker.js"],
  format: "cjs",
  platform: "node",
  minify: true,
  nodePaths: [join(extension, "node_modules")],
  loader: { ".node": "file" },
  inject: ["./scripts/importMetaUrl.js"],
  define: { "import.meta.url": "importMetaUrl" },
  supported: { "dynamic-import": false },
  metafile: true,
  write: false,
  logLevel: "error",
});
const extensionGraph = {};
for (const file of bundle.outputFiles) {
  const name = portable(relative(extension, file.path));
  const inputs = bundle.metafile.outputs[name].inputs;
  extensionGraph[name] = {
    sha256: digest(file.contents),
    sources: Object.keys(inputs)
      .filter((key) => inputs[key].bytesInOutput > 0)
      .map((key) => withinBase(resolve(extension, key)))
      .sort(),
  };
}
writeFileSync(
  join(work, "extension-inputs.json"),
  JSON.stringify(extensionGraph, null, 2) + "\n",
);
console.log(
  "Rebuilt in memory",
  Object.keys(extensionGraph).length,
  "extension outputs",
);
process.chdir(gui);
// The checked-in config uses the CommonJS directory global. The in-memory
// config runner does not inject it like Vite's normal on-disk bundler.
globalThis.__dirname = gui;
const { build } = await import(
  pathToFileURL(join(gui, "node_modules/vite/dist/node/index.js")).href
);
const result = await build({
  root: gui,
  configFile: join(gui, "vite.config.ts"),
  configLoader: "runner",
  cacheDir: join(work, "vite-cache"),
  envDir: work,
  envFile: false,
  logLevel: "error",
  build: { write: false, sourcemap: false, outDir: join(work, "unused") },
});
const outputs = {};
for (const chunk of result.output) {
  const sources = [];
  if (chunk.type === "chunk") {
    for (const [id, info] of Object.entries(chunk.modules)) {
      if (!info.renderedLength && !id.includes(".css")) continue;
      const clean = id.replace(/^\0/, "").split("?")[0];
      if (!/^(?:[A-Za-z]:[\\/]|\/)/.test(clean)) continue;
      sources.push(withinBase(clean));
    }
  }
  const bytes = chunk.type === "chunk" ? chunk.code : chunk.source;
  outputs[chunk.fileName] = {
    sha256: digest(bytes),
    sources: [...new Set(sources)].sort(),
  };
}
writeFileSync(
  join(work, "gui-inputs.json"),
  JSON.stringify(outputs, null, 2) + "\n",
);
console.log("Rebuilt in memory", Object.keys(outputs).length, "GUI outputs");
