'use strict';

const path = require('node:path');
const linux = process.platform === 'linux';

function tools(appRoot) {
  const root = path.join(appRoot, 'school');
  return linux ? {
    python: '/usr/bin/python3', compiler: '/usr/bin/g++', format: '/usr/bin/clang-format'
  } : {
    python: path.join(root, 'python', 'python.exe'),
    compiler: path.join(root, 'cpp', 'bin', 'g++.exe'),
    format: path.join(root, 'cpp', 'bin', 'clang-format.exe')
  };
}

function packages(context) {
  const dir = context.globalStorageUri;
  if (!dir || dir.authority || !['file', 'vscode-userdata'].includes(dir.scheme)) return {};
  const local = dir.scheme === 'file' ? dir : dir.with({ scheme: 'file' });
  if (!path.isAbsolute(local.fsPath)) return {};
  return { XY_LIGHT_PACKAGES: path.join(local.fsPath, 'packages', process.platform + '-' + process.arch) };
}

// Student processes never need IDE authentication, Python startup hooks,
// user-defined Tcl search paths or Node preload options.
function environment() {
  const env = {};
  const allowed = /^(SystemRoot|SystemDrive|windir|Path|PATHEXT|ComSpec|TEMP|TMP|APPDATA|LOCALAPPDATA|ProgramData|ProgramFiles(?:\(x86\))?|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH)$/i;
  const desktop = /^(HOME|USER|LANG|LC_ALL|LC_CTYPE|TMPDIR|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|XAUTHORITY|TERM|COLORTERM)$/;
  for (const [k, value] of Object.entries(process.env)) {
    if (allowed.test(k) || (linux && desktop.test(k))) env[k] = value;
  }
  return env;
}

module.exports = { tools, packages, environment };
