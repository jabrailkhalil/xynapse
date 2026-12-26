import ignore from "ignore";
import type {
  ContextItemWithId,
  FileType,
  IDE,
  RangeInFile,
} from "../../../../index.js";
import {
  DEFAULT_IGNORE,
  gitIgArrayFromFile,
} from "../../../../indexing/ignore.js";
import { getGlobalXynapseIgArray } from "../../../../indexing/xynapseignore.js";
import {
  findUriInDirs,
  getUriPathBasename,
  joinPathsToUri,
} from "../../../../util/uri.js";

const MAX_EXPLORE_DEPTH = 2;

const LANGUAGE_DEP_MGMT_FILENAMES = [
  "package.json",
  "requirements.txt",
  "pyproject.toml",
  "setup.py",
  "setup.cfg",
  "Gemfile",
  "pom.xml",
  "build.gradle",
  "composer.json",
  "Cargo.toml",
  "go.mod",
  "CMakeLists.txt",
  "Makefile",
  "packages.config",
  "pubspec.yaml",
  "Project.toml",
  "mix.exs",
  "rebar.config",
  "shard.yml",
  "Package.swift",
  "dependencies.gradle",
  "Podfile",
  "dub.json",
];

async function getEntriesFilteredByIgnore(dir: string, ide: IDE) {
  const ig = ignore().add(DEFAULT_IGNORE).add(getGlobalXynapseIgArray());
  const entries = await ide.listDir(dir);

  const ignoreUri = joinPathsToUri(dir, ".gitignore");
  const fileExists = await ide.fileExists(ignoreUri);

  if (fileExists) {
    const gitIgnore = await ide.readFile(ignoreUri);
    const igPatterns = gitIgArrayFromFile(gitIgnore);
    ig.add(igPatterns);
  }

  const workspaceDirs = await ide.getWorkspaceDirs();

  const withRelativePaths = entries
    .filter(
      (entry) =>
        entry[1] === (1 as FileType.File) ||
        entry[1] === (2 as FileType.Directory),
    )
    .map((entry) => {
      const { relativePathOrBasename } = findUriInDirs(entry[0], workspaceDirs);
      return {
        uri: entry[0],
        type: entry[1],
        basename: getUriPathBasename(entry[0]),
        relativePath:
          relativePathOrBasename +
          (entry[1] === (2 as FileType.Directory) ? "/" : ""),
      };
    });

  return withRelativePaths.filter((entry) => !ig.ignores(entry.relativePath));
}

async function gatherProjectContext(
  ide: IDE,
  signal: AbortSignal,
  maxChars: number,
) {
  const workspaceDirs = await ide.getWorkspaceDirs();
  if (workspaceDirs.length === 0) return { content: "", truncated: false };

  const workspaceDir = workspaceDirs[0];
  let context = "";
  let truncated = false;

  async function exploreDirectory(dir: string, currentDepth: number = 0) {
    if (
      currentDepth > MAX_EXPLORE_DEPTH ||
      signal?.aborted ||
      context.length >= maxChars
    ) {
      return;
    }

    const entries = await getEntriesFilteredByIgnore(dir, ide);

    for (const entry of entries) {
      if (signal?.aborted || context.length >= maxChars) break;
      if (entry.type === (2 as FileType.Directory)) {
        context += `Folder: ${entry.relativePath}\n`;
        await exploreDirectory(entry.uri, currentDepth + 1);
        continue;
      }
      const readme = entry.basename.toLowerCase() === "readme.md";
      if (!readme && !LANGUAGE_DEP_MGMT_FILENAMES.includes(entry.basename))
        continue;
      try {
        const content = await ide.readFile(entry.uri);
        const limit = readme ? 2000 : 3000;
        const label = readme ? "README" : entry.basename;
        truncated ||= content.length > limit;
        context += `\n${label} (${entry.relativePath}):\n${content.slice(0, limit)}`;
        if (content.length > limit) context += "\n... (truncated)";
        context += "\n\n";
      } catch {
        // Skip unreadable files.
      }
    }
  }

  try {
    await exploreDirectory(workspaceDir);
  } catch {
    // If context gathering fails, continue without it
  }

  return {
    content: context.slice(0, maxChars),
    truncated: truncated || context.length >= maxChars,
  };
}

// The provider sees context inside a JSON string. Count escaped newlines,
// quotes and control characters without the two surrounding quotes.
function jsonStringLength(text: string) {
  return JSON.stringify(text).length - 2;
}

function markedExcerpt(text: string, limit: number) {
  const marker = "\n... (context truncated by host)";
  let remaining = limit - jsonStringLength(marker);
  if (remaining < 0) return "";
  let end = 0;
  // Iterate by code point so the cut cannot split a surrogate pair.
  for (const point of text) {
    remaining -= jsonStringLength(point);
    if (remaining < 0) break;
    end += point.length;
  }
  return text.slice(0, end) + marker;
}

export async function gatherPlanningContext(
  ide: IDE,
  contextItems: ContextItemWithId[],
  selectedCode: RangeInFile[],
  signal: AbortSignal,
  maxChars = 90_000,
): Promise<{ content: string; truncated: boolean }> {
  let combined = "";
  let truncated = false;
  const append = (text: string) => {
    const block = combined ? "\n\n" + text : text;
    const remaining = maxChars - combined.length;
    if (block.length > remaining) truncated = true;
    combined += block.slice(0, remaining);
  };
  // Keep the user's excerpts ahead of a potentially much larger automatic
  // current-file attachment, preserving order within each group.
  for (const selection of selectedCode) {
    if (signal.aborted || truncated) break;
    try {
      // Older editors kept only line numbers in their selection labels.
      // Re-reading can lose a single line or include later changes.
      const content =
        "contents" in selection && typeof selection.contents === "string"
          ? selection.contents
          : await ide.readRangeInFile(selection.filepath, selection.range);
      append(`Selected code: ${selection.filepath}\n${content}`);
    } catch {
      append(`Selected code unavailable: ${selection.filepath}`);
    }
  }
  for (const item of contextItems) {
    if (signal.aborted || truncated) break;
    append(`Attached context: ${item.name}\n${item.content}`);
  }

  try {
    if (!signal.aborted && !truncated) {
      const project = await gatherProjectContext(ide, signal, 32_000);
      if (project.content) append("Repository overview:\n" + project.content);
      truncated ||= project.truncated;
    }
  } catch {
    // Explicit context still makes the run useful when repository discovery fails.
  }
  if (truncated || jsonStringLength(combined) > maxChars) {
    return { content: markedExcerpt(combined, maxChars), truncated: true };
  }
  return { content: combined, truncated: false };
}
