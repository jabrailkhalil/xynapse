import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isValidPlanContent,
  normalizeBvcPlanHeadings as repair,
} from "../dist/index.js";

const sections = [
  "Description",
  "Disputed Decisions",
  "File Structure",
  "File Descriptions",
  "Implementation Order",
  "Technologies",
];

function fixture(mask = 127, options = {}) {
  const { bodies = {}, eol = "\n", names = sections } = options;
  const lines = [mask & 1 ? "## Project Plan" : "# Project Plan"];
  for (const [index, name] of names.entries()) {
    const prefix = mask & (2 << index) ? "### " : "## ";
    lines.push("", prefix + name, bodies[name] ?? "Step " + index);
  }
  return lines.join(eol);
}

const shifted = fixture();
const strict = fixture(0);

test("only the uniform +1 shift is repairable across all 128 level mixtures", () => {
  assert.equal(isValidPlanContent(shifted), false);
  assert.equal(isValidPlanContent(strict), true);
  for (let mask = 0; mask <= 127; ++mask) {
    assert.equal(repair(fixture(mask)), mask === 127 ? strict : undefined);
  }
  for (const content of [strict, "", null, undefined, {}, 4]) {
    assert.equal(repair(content), undefined);
  }
  assert.equal(repair(repair(shifted)), undefined);
});

test("alter only seven marker bytes including around mixed line endings", () => {
  const options = {
    eol: "\r\n",
    bodies: {
      Description: "  Keep trailing spaces.  \r\n\tPreserve tabs.\nΔ 😀",
      "File Structure": "  ~~~text\r\n## Project Plan\r\n### Description\r\n  ~~~",
      "Implementation Order": [
        "````md",
        "```",
        "### Technologies",
        "<!-- literal snippet -->",
        "```",
        "````",
      ].join("\r\n"),
    },
  };
  const full = (mask) => "\r\n" + fixture(mask, options) + "\n   \r\n";
  const out = repair(full(127));
  assert.equal(out, full(0));
  assert.ok(isValidPlanContent(out));
  assert.equal(Buffer.byteLength(full(127)) - Buffer.byteLength(out), 7);
});

test("allow named appendices only after six populated sections", () => {
  const more = "\n## Notes\n### Step 1\nCheck results.\n#### Examples\nText";
  assert.equal(repair(shifted + more), strict + more);
  assert.equal(
    repair(shifted.replace("### File Structure", more + "\n### File Structure")),
    undefined,
  );
  assert.equal(
    repair(fixture(127, { bodies: { Technologies: "" } }) + more),
    undefined,
  );
  assert.equal(repair(shifted + "\n# Another document\nBody"), undefined);
  assert.equal(repair(shifted + "\n###\nBody"), undefined);
  const names = [...sections].reverse();
  assert.equal(repair(fixture(127, { names })), fixture(0, { names }));
});

test("every title and every required section must be unique and exact", () => {
  for (const name of ["Project Plan", ...sections]) {
    for (let level = 1; level <= 6; level++) {
      const extra = "\n" + "#".repeat(level) + " " + name + "\nExtra";
      assert.equal(repair(shifted + extra), undefined);
    }
    const heading = (name === "Project Plan" ? "## " : "### ") + name;
    assert.equal(repair(shifted.replace(heading, "")), undefined);
    assert.equal(repair(shifted.replace(heading, heading + " ")), undefined);
    assert.equal(repair(shifted.replace(heading, " " + heading)), undefined);
    assert.equal(
      repair(shifted + "\n## **" + name.toUpperCase() + "** ###"),
      undefined,
    );
    assert.equal(repair(shifted + "\n\n" + name + "\n---"), undefined);
    assert.equal(repair(shifted + "\n\n" + name + "\n==="), undefined);
  }
  assert.equal(repair("Some text\n" + shifted), undefined);
  assert.equal(repair(shifted.replace("\n\n", "\r")), undefined);
});

test("empty or hidden content cannot fill a section", () => {
  for (const body of [
    "",
    " \n\t  ",
    "\u200b",
    "---",
    "- ",
    "```py\n\n```",
    "~~~\n  \n~~~",
    "~~~\n\u200b\n~~~",
    "<!-- hidden section text -->",
    "<span hidden>text</span>",
    "[id]: https://example.invalid",
    "[id]:\n  https://example.invalid",
    "[id]: /foo\n  \"title\"",
    "1.",
    "2)",
    "> 1. ",
    "1. &nbsp;",
    "&#8203;&#x200B;",
    "[](/empty)",
    "![description](missing.png)",
    "\u3164",
    "\u1160",
    "- > ### Description",
    "> - [ref]: /hidden",
    "#### Body heading",
  ]) {
    for (const name of sections) {
      assert.equal(repair(fixture(127, { bodies: { [name]: body } })), undefined);
    }
  }
});

test("reject hidden templates, malformed fences and ambiguous boundaries", () => {
  for (const [before, after] of [
    ["<!--\n", "\n-->"],
    ["<details>\n", "\n</details>"],
    ["```md\n", "\n```"],
    ["~~~\n", "\n~~~"],
  ]) {
    assert.equal(repair(before + shifted + after), undefined);
    assert.equal(
      repair(shifted + "\n" + before + shifted + after),
      before.startsWith("<")
        ? undefined
        : strict + "\n" + before + shifted + after,
    );
  }
  for (const extra of [
    "```js\nunclosed",
    "~~~~\ntext\n~~~",
    "```\ntext\n~~~",
    "<!-- hidden",
    "<!-- extra -->",
    "-->",
    "> ### Description",
    "- ### Technologies",
  ]) {
    assert.equal(repair(shifted + "\n" + extra), undefined);
  }
});
