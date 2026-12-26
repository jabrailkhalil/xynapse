// The parent handles HTTPS. This process sees the fixed prompts and normalized votes only.
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { run } from "./bench.mjs";
const reader = createInterface({input:process.stdin, crlfDelay:Infinity});
const iterator = reader[Symbol.asyncIterator]();
const send = data => process.stdout.write(JSON.stringify(data) + "\n");
try {
  const result = await run(async request => {
    send({ request });
    const row = await iterator.next();
    assert(!row.done,"The model process stopped");
    return JSON.parse(row.value);
  }, row => send({row}));
  send({result});
} finally {
  reader.close();
}
