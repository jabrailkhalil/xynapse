'use strict';

const path = require('node:path');
const { environment, packages, tools } = require('./runtime');

function options(vscode, context, cwd) {
  const env = environment();
  const libraries = packages(context).XY_LIGHT_PACKAGES;
  const windows = process.platform === 'win32';
  if (libraries) {
    env.PIP_TARGET = libraries;
    env.PIP_ONLY_BINARY = ':all:';
    if (windows) env.XY_LIGHT_SHELL_PACKAGES = libraries;
    else env.PYTHONPATH = libraries;
  }
  if (windows) {
    const { python, compiler } = tools(vscode.env.appRoot);
    // Keep the school's PATH intact outside this shell. Windows treats
    // "Path" and "PATH" as one variable, even on a case-sensitive JS object.
    const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'Path';
    env[key] = [path.dirname(python), path.dirname(compiler), env[key]].filter(Boolean).join(';');
    env.NoDefaultCurrentDirectoryInExePath = '1';
  }
  return {
    name: 'Терминал',
    iconPath: new vscode.ThemeIcon('terminal'),
    location: vscode.TerminalLocation.Panel,
    shellPath: windows ? path.join(process.env.SystemRoot, 'System32', 'cmd.exe') : '/bin/bash',
    shellArgs: windows ? ['/d', '/k', 'chcp 65001>nul'] : ['--noprofile', '--norc', '-i'],
    cwd, env, strictEnv: true, isTransient: true,
  };
}

function createShell(vscode, context, docs) {
  const { window, workspace } = vscode;
  let shell;
  let opening;
  function checkWorkspace() {
    if (!workspace.isTrusted || vscode.env.remoteName) {
      throw Error('Терминал доступен только в доверенном локальном окне.');
    }
  }
  context.subscriptions.push(window.onDidCloseTerminal(closed => {
    if (shell === closed) shell = undefined;
  }));
  async function open() {
    checkWorkspace();
    if (!shell || shell.exitStatus) {
      const cwd = await docs.terminalFolder();
      checkWorkspace();
      shell = window.createTerminal(options(vscode, context, cwd));
    }
    // Keep the prompt separate from the runner and Python REPL. Switching
    // between them must preserve a pupil's input, working directory and jobs.
    shell.show(false);
  }
  return () => opening ??= open().finally(() => { opening = undefined; });
}

module.exports = { createShell };
