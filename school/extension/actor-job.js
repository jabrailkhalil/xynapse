'use strict';

// The terminal owns stdin/stdout (including interactive «ввод»). A private,
// per-run directory carries only the initial environment and a bounded trace.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

async function actorJob(input, notify) {
  const parent = path.resolve(os.tmpdir());
  const directory = await fsp.mkdtemp(path.join(parent, 'xy-kumir-'));
  const result = path.join(directory, 'result.json');
  let watcher, fallback, closed = false;
  function cleanup() {
    if (closed) return;
    closed = true;
    watcher?.close();
    clearInterval(fallback);
    if (path.dirname(directory) === parent && /^xy-kumir-[\w-]{6}$/.test(path.basename(directory))) {
      fs.rm(directory, { force: true, recursive: true, maxRetries: 8, retryDelay: 180 }, () => {});
    }
  }
  function finish(data) {
    if (closed) return;
    cleanup();
    notify(data);
  }
  // The writer atomically renames a finished JSON document. Also check at
  // terminal close in case Enter beat the filesystem notification.
  function read() {
    if (closed || !fs.existsSync(result)) return;
    try {
      const info = fs.lstatSync(result);
      if (!info.isFile() || info.size > 8 * 1024 * 1024) throw Error();
      const value = JSON.parse(fs.readFileSync(result, 'utf8'));
      if (value.actor !== input.actor || ['steps', 'paths', 'labels'].some(key =>
        value[key] != null && (!Array.isArray(value[key]) || value[key].length > 20000))) throw Error();
      finish(value);
    } catch {
      finish({ actor: input.actor, error: 'Не удалось прочитать результат исполнителя.' });
    }
  }
  try {
    await fsp.writeFile(path.join(directory, 'input.json'), JSON.stringify(input), { flag: 'wx', mode: 0o600 });
    try {
      watcher = fs.watch(directory, { persistent: false }, read);
      watcher.on('error', () => watcher.close());
    } catch { /* Fall back to a timer on filesystems without change events. */ }
    fallback = setInterval(read, watcher ? 1200 : 230);
    fallback.unref();
    return { directory, dispose() { read(); finish(null); } };
  } catch (err) {
    cleanup();
    throw err;
  }
}

module.exports = { actorJob };
