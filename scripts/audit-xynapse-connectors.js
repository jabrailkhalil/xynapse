#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const childProcess = require("child_process");
const { isDeepStrictEqual } = require("util");

const repoRoot = path.resolve(__dirname, "..");

const usage =
  "node scripts/audit-xynapse-connectors.js [--extension-root <unpacked-extension>]";

function extensionRootsFor(args) {
  if (args.length) {
    const supplied =
      args.length === 2 && args[0] === "--extension-root"
        ? args[1]
        : args.length === 1 && args[0].startsWith("--extension-root=")
        ? args[0].slice("--extension-root=".length)
        : undefined;
    if (!supplied?.trim() || supplied.startsWith("--")) throw new Error(usage);
    // Standalone VSIX audit. Never inspect default roots or portable overrides.
    let root = path.resolve(supplied);
    if (
      !exists(path.join(root, "package.json")) &&
      exists(path.join(root, "extension", "package.json"))
    ) {
      root = path.join(root, "extension");
    }
    return [{ name: "extension", root, required: true }];
  }
  return [
    {
      name: "source",
      root: path.join(repoRoot, "vscode", "extensions", "xynapse-assistant"),
      required: true,
    },
    {
      name: "app",
      root: path.join(
        repoRoot,
        "VSCode-win32-x64",
        "resources",
        "app",
        "extensions",
        "xynapse-assistant",
      ),
      required: false,
    },
    {
      name: "portable",
      root:
        process.env.XYNAPSE_PORTABLE_EXTENSION_ROOT ||
        path.join(
          repoRoot,
          "portable-build",
          "xynapse-portable",
          "resources",
          "app",
          "extensions",
          "xynapse-assistant",
        ),
      required: false,
    },
  ];
}

const parityFiles = [
  "xynapse-config.yaml",
  "config_schema.json",
  "xynapse_rc_schema.json",
  path.join("out", "extension.js"),
  path.join("gui", "assets", "index.js"),
];

const connectorProviders = new Set(["yandex_gpt", "gigachat", "fireworks"]);

// Public IDs and messages remain stable across bundling and minification.
const environmentProviders = [
  "nvidia_nim",
  "open_router",
  "deepseek",
  "lmstudio",
  "llamacpp",
  "ollama",
  "kimi",
  "wafer",
  "opencode",
  "zai",
  "fireworks",
];
const sharedRequests = [
  "runtimePrompt",
  "runtimeStop",
  "openEnvironment",
  "listLabHistory",
  "openLabArtifact",
];
const sharedEvents = ["labRunEvent", "environmentEvent"];
const environmentActions = ["startServer", "startClient", "stopServer"];
const modelSelector = [
  "action",
  "runId",
  "workspaceDir",
  "permissionMode",
  "environmentProvider",
  "environmentModel",
  "environmentModelTitle",
];
const hostOnlyFields = [
  "environmentApiKey",
  "environmentBaseUrl",
  "environmentFolderId",
];

function hasString(bundle, id) {
  return ['"', "'", "\x60"].some((quote) =>
    bundle.includes(quote + id + quote),
  );
}

// A provider mentioned in an alias table is not necessarily installed.
// In the extension bundle, require an actual provider ID and its corresponding
// public model reference in the same object. Property order is immaterial.
function registeredEnvironmentIds(bundle) {
  const found = new Set();
  const ids = /\bid["'\x60]?\s*:\s*["'\x60]([a-z0-9_]+)["'\x60]/g;
  for (const match of bundle.matchAll(ids)) {
    const id = match[1];
    if (!environmentProviders.includes(id) || found.has(id)) continue;
    const start = bundle.lastIndexOf("{", match.index);
    const end = bundle.indexOf("}", match.index);
    if (start < 0 || end < 0) continue;
    const entry = bundle.slice(start, end);
    if (['"', "'", "\x60"].some((quote) => entry.includes(quote + id + "/"))) {
      found.add(id);
    }
  }
  return found;
}

function missingContract(bundle, host) {
  const required = [
    ...(host ? [] : environmentProviders),
    ...environmentActions,
    ...[...sharedRequests, ...sharedEvents].map((key) => "xynapse/" + key),
  ];
  if (host) {
    required.push(
      ...connectorProviders,
      "xynapse/runtimeDoctor",
      ...[...sharedRequests, "runtimeDoctor"].map((key) => "xynapse." + key),
    );
  }
  const missing = required.filter((id) => !hasString(bundle, id));
  if (host) {
    const registered = registeredEnvironmentIds(bundle);
    missing.push(...environmentProviders.filter((id) => !registered.has(id)));
  }
  return missing;
}

// Scan the keys of a literal request object without evaluating the bundle.
// Skip quoted strings and nested values. Response properties such as
// environmentBaseUrl and environmentApiKeyConfigured are legitimate elsewhere.
function objectKeys(bundle, offset) {
  const keys = new Set();
  let depth = 1;
  let keyExpected = true;
  for (let i = offset; i < bundle.length; i++) {
    const ch = bundle[i];
    if (/\s/.test(ch)) continue;
    if (ch === "/" && (bundle[i + 1] === "/" || bundle[i + 1] === "*")) {
      const line = bundle[i + 1] === "/";
      const end = bundle.indexOf(line ? "\n" : "*/", i + 2);
      if (end < 0) break;
      i = end + (line ? 0 : 1);
      continue;
    }
    if (keyExpected && depth === 1) {
      const match = /^(?:(["'\x60])([\w$]+)\1|([\w$]+))\s*(?=[:,}])/.exec(
        bundle.slice(i, i + 128),
      );
      if (match) keys.add(match[2] || match[3]);
      keyExpected = false;
    }
    if (ch === '"' || ch === "'" || ch === "\x60") {
      while (++i < bundle.length && bundle[i] !== ch) {
        if (bundle[i] === "\\") i++;
      }
    } else if ("{[(".includes(ch)) {
      depth++;
    } else if ("}])".includes(ch)) {
      if (--depth === 0) return keys;
    } else if (ch === "," && depth === 1) {
      keyExpected = true;
    }
  }
  return new Set();
}

function inspectEnvironmentRequests(bundle, version) {
  const launch = /(["'\x60])xynapse\/openEnvironment\1\s*,\s*\{/g;
  const requests = Array.from(bundle.matchAll(launch), (match) =>
    objectKeys(bundle, match.index + match[0].length),
  );
  const failures = [];
  const warnings = [];
  if (!requests.some((keys) => modelSelector.every((key) => keys.has(key)))) {
    failures.push(
      "GUI is missing the xynapse/openEnvironment model selection payload",
    );
  }
  const forbidden = hostOnlyFields.filter((key) =>
    requests.some((keys) => keys.has(key)),
  );
  if (forbidden.length) {
    const report = /^1\.0\.\d+(?:[-+].*)?$/.test(version) ? warnings : failures;
    report.push(
      "GUI sends host-only fields in xynapse/openEnvironment: " +
        forbidden.join(", "),
    );
  }
  return { failures, warnings };
}

function exists(filePath) {
  return fs.existsSync(filePath);
}

function readText(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

function sha256(filePath) {
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(filePath))
    .digest("hex");
}

function parityMatches(sourcePath, candidatePath, relativePath) {
  if (relativePath.endsWith(".json")) {
    try {
      return isDeepStrictEqual(
        JSON.parse(readText(sourcePath)),
        JSON.parse(readText(candidatePath)),
      );
    } catch {
      return false;
    }
  }

  return sha256(candidatePath) === sha256(sourcePath);
}

function parseScalar(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseModelsFromConfig(configPath) {
  const lines = readText(configPath).split(/\r?\n/);
  const models = [];
  let inModels = false;
  let inRoles = false;
  let current = null;

  const flush = () => {
    if (current) {
      current.roles = Array.from(new Set(current.roles));
      models.push(current);
      current = null;
    }
  };

  for (const line of lines) {
    if (/^\s*models:\s*$/.test(line)) {
      inModels = true;
      continue;
    }
    if (inModels && /^\S/.test(line) && !/^\s*-\s/.test(line)) {
      flush();
      break;
    }
    if (!inModels) {
      continue;
    }

    const modelStart = line.match(/^\s{2}-\s+name:\s*(.+?)\s*$/);
    if (modelStart) {
      flush();
      current = {
        name: parseScalar(modelStart[1]),
        provider: "",
        model: "",
        folderId: "",
        roles: [],
      };
      inRoles = false;
      continue;
    }
    if (!current) {
      continue;
    }

    const keyValue = line.match(/^\s{4}([A-Za-z][A-Za-z0-9_]*):\s*(.*?)\s*$/);
    if (keyValue) {
      const [, key, value] = keyValue;
      inRoles = key === "roles";
      if (key === "provider" || key === "model" || key === "folderId") {
        current[key] = parseScalar(value);
      }
      continue;
    }

    if (inRoles) {
      const role = line.match(/^\s{6}-\s*(.+?)\s*$/);
      if (role) {
        current.roles.push(parseScalar(role[1]));
      }
    }
  }
  flush();
  return models;
}

function normalizeModels(models) {
  return models
    .map((model) =>
      [
        model.name,
        model.provider,
        model.model,
        model.folderId ? "<folderId>" : "",
        model.roles.slice().sort().join(","),
      ].join("|"),
    )
    .sort();
}

function providerCounts(models) {
  const counts = new Map();
  for (const model of models) {
    counts.set(model.provider, (counts.get(model.provider) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([provider, count]) => `${provider}:${count}`)
    .join(", ");
}

function roleCounts(models) {
  const counts = new Map();
  for (const model of models) {
    for (const role of model.roles) {
      counts.set(role, (counts.get(role) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([role, count]) => `${role}:${count}`)
    .join(", ");
}

const nativeProviders = new Set([
  "yandex",
  "yandex_gpt",
  "yandexgpt",
  "yandex_cloud",
  "yandex_openai",
  "anthropic",
  "openai",
  "open_ai",
  "openai_compatible",
  "openaicompatible",
  "deepseek",
  "deep_seek",
  "xai",
  "x_ai",
  "grok",
  "dashscope",
  "qwen",
  "kimi",
  "moonshot",
]);

function runtimeSupported(model) {
  // A model name can mention a different provider. Only the configured host
  // determines whether native Core can run a bundled connector.
  return nativeProviders.has(
    model.provider.toLowerCase().replace(/[\s-]+/g, "_"),
  );
}

function packageConnectorKeys(packagePath) {
  const data = JSON.parse(readText(packagePath));
  return {
    name: data.name,
    publisher: data.publisher,
    version: data.version,
  };
}

function runHelp(binaryPath) {
  try {
    return childProcess.execFileSync(binaryPath, ["--help"], {
      cwd: path.dirname(binaryPath),
      env: {
        SystemRoot: process.env.SystemRoot,
        PATH: process.env.PATH,
        HOME: path.dirname(binaryPath),
        USERPROFILE: path.dirname(binaryPath),
      },
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    });
  } catch {
    return "";
  }
}

function nodeCheck(jsPath) {
  try {
    childProcess.execFileSync(process.execPath, ["--check", jsPath], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 30000,
    });
    return "";
  } catch (error) {
    return String(error.stdout || error.stderr || error.message || error);
  }
}

function audit(extensionRoots) {
  const failures = [];
  const fail = (message) => failures.push(message);
  const presentRoots = extensionRoots.filter((entry) => exists(entry.root));

  for (const entry of extensionRoots) {
    if (entry.required && !exists(entry.root)) {
      fail(`${entry.name}: missing extension root ${entry.root}`);
    }
  }

  const source = presentRoots.find((entry) => entry.required);
  if (!source) {
    throw new Error(failures.join("\n"));
  }

  const sourceConfigPath = path.join(source.root, "xynapse-config.yaml");
  const sourceModels = exists(sourceConfigPath)
    ? parseModelsFromConfig(sourceConfigPath)
    : [];
  const sourceSignature = normalizeModels(sourceModels);

  console.log("Xynapse connector audit");
  console.log(
    `- ${source.name} models: ${sourceModels.length} (${providerCounts(
      sourceModels,
    )})`,
  );
  console.log(`- ${source.name} roles: ${roleCounts(sourceModels)}`);

  for (const provider of new Set(sourceModels.map((model) => model.provider))) {
    if (!connectorProviders.has(provider)) {
      fail(`${source.name}: unknown configured provider "${provider}"`);
    }
  }

  for (const entry of presentRoots) {
    console.log(`\n[${entry.name}] ${entry.root}`);

    for (const file of [
      "package.json",
      "xynapse-config.yaml",
      "config_schema.json",
      "xynapse_rc_schema.json",
      path.join("out", "extension.js"),
      path.join("gui", "assets", "index.js"),
      path.join(
        "bin",
        process.platform === "win32" ? "xynapse.exe" : "xynapse",
      ),
    ]) {
      const fullPath = path.join(entry.root, file);
      if (!exists(fullPath)) {
        fail(`${entry.name}: missing ${file}`);
        continue;
      }
      console.log(`  ok ${file}`);
    }

    const legacyRuntime = path.join(
      entry.root,
      "bin",
      process.platform === "win32" ? "claw.exe" : "claw",
    );
    if (exists(legacyRuntime)) {
      fail(
        `${entry.name}: legacy runtime still present at ${path.relative(
          repoRoot,
          legacyRuntime,
        )}`,
      );
    }

    const packagePath = path.join(entry.root, "package.json");
    const keys = exists(packagePath)
      ? packageConnectorKeys(packagePath)
      : undefined;
    if (keys) {
      if (keys.name !== "xynapse-assistant" || keys.publisher !== "xynapse") {
        fail(
          `${entry.name}: package identity is ${keys.publisher}.${keys.name}, expected xynapse.xynapse-assistant`,
        );
      }
    }

    const configPath = path.join(entry.root, "xynapse-config.yaml");
    if (exists(configPath)) {
      const models = parseModelsFromConfig(configPath);
      const signature = normalizeModels(models);
      console.log(`  models ${models.length} (${providerCounts(models)})`);
      if (JSON.stringify(signature) !== JSON.stringify(sourceSignature)) {
        fail(
          `${entry.name}: xynapse-config.yaml model list differs from source`,
        );
      }
    }

    const extensionJs = path.join(entry.root, "out", "extension.js");
    if (exists(extensionJs)) {
      const syntaxError = nodeCheck(extensionJs);
      if (syntaxError) {
        fail(
          `${entry.name}: out/extension.js syntax check failed: ${
            syntaxError.split(/\r?\n/)[0]
          }`,
        );
      }
      const bundled = readText(extensionJs);
      for (const id of missingContract(bundled, true)) {
        fail(`${entry.name}: bundled extension is missing ${id}`);
      }
      for (const marker of [
        "environmentProvider",
        "environmentModelTitle",
        "Environment proxy server stopped.",
        "clientRunning",
      ]) {
        if (!bundled.includes(marker)) {
          fail(
            `${entry.name}: bundled extension is missing Environment marker ${marker}`,
          );
        }
      }
    }

    const guiJs = path.join(entry.root, "gui", "assets", "index.js");
    if (exists(guiJs)) {
      const syntaxError = nodeCheck(guiJs);
      if (syntaxError) {
        fail(
          `${entry.name}: gui/assets/index.js syntax check failed: ${
            syntaxError.split(/\r?\n/)[0]
          }`,
        );
      }
      const bundled = readText(guiJs);
      for (const id of missingContract(bundled, false)) {
        fail(`${entry.name}: bundled GUI is missing ${id}`);
      }
      const contract = inspectEnvironmentRequests(bundled, keys?.version);
      for (const message of contract.failures)
        fail(`${entry.name}: ${message}`);
      for (const message of contract.warnings)
        console.warn(`WARNING ${entry.name}: ${message}`);
      for (const marker of [
        "Stop proxy",
        "Terminal open",
        "xynapse.environmentPermissionMode",
      ]) {
        if (!bundled.includes(marker)) {
          fail(`${entry.name}: bundled GUI is missing ${marker}`);
        }
      }
    }

    const runtimePath = path.join(
      entry.root,
      "bin",
      process.platform === "win32" ? "xynapse.exe" : "xynapse",
    );
    if (
      exists(runtimePath) &&
      keys?.name === "xynapse-assistant" &&
      keys.publisher === "xynapse"
    ) {
      const help = runHelp(runtimePath);
      if (!help.includes("Xynapse runtime") || !help.includes("Usage:")) {
        fail(`${entry.name}: runtime help does not look like Xynapse runtime`);
      }
    }
  }

  for (const file of parityFiles) {
    const sourceFile = path.join(source.root, file);
    if (!exists(sourceFile)) {
      continue;
    }
    for (const entry of presentRoots.filter((item) => item !== source)) {
      const candidate = path.join(entry.root, file);
      if (exists(candidate) && !parityMatches(sourceFile, candidate, file)) {
        fail(`${entry.name}: ${file} differs from source`);
      }
    }
  }

  const runtimeModels = sourceModels.filter(runtimeSupported);
  const chatRuntimeModels = runtimeModels.filter((model) =>
    model.roles.includes("chat"),
  );
  const unsupportedRuntimeModels = sourceModels.filter(
    (model) => !runtimeSupported(model),
  );
  if (chatRuntimeModels.length === 0) {
    fail(
      `${source.name}: no chat-capable model is supported by Xynapse Core runtime`,
    );
  }

  console.log("\nConnector matrix:");
  console.log(
    "- Required IDE connector IDs: " + [...connectorProviders].join(", "),
  );
  console.log(
    "- Required Environment provider IDs: " + environmentProviders.join(", "),
  );
  console.log(`- Core runtime models: ${runtimeModels.length} supported`);
  console.log(
    `- Core runtime unsupported by design: ${
      unsupportedRuntimeModels.length
        ? unsupportedRuntimeModels
            .map((model) => `${model.name} (${model.provider})`)
            .join(", ")
        : "none"
    }`,
  );

  if (failures.length > 0) {
    console.error("\nFAILED");
    for (const failure of failures) {
      console.error(`- ${failure}`);
    }
    return 1;
  }

  console.log(
    presentRoots.length === 1
      ? "\nOK: connector bundle checks passed."
      : `\nOK: connector bundles are in sync across ${presentRoots
          .map((entry) => entry.name)
          .join(", ")}.`,
  );
  return 0;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log(usage);
  } else {
    try {
      process.exitCode = audit(extensionRootsFor(args));
    } catch (error) {
      console.error("FAILED: " + error.message);
      process.exitCode = 1;
    }
  }
}

module.exports = {
  extensionRootsFor,
  inspectEnvironmentRequests,
  missingContract,
};
