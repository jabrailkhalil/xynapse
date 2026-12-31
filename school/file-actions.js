// Use the native zoom for the entire workbench. Group small touchpad deltas
// so a high-resolution wheel does not zoom once per pixel.
const lightWheels = new WeakMap();
function lightWheel(target, commands, delta, mode) {
  if (!Number.isFinite(delta) || !delta) return;
  const now = performance.now();
  const amount = delta * (mode === 1 ? 36 : mode === 2 ? 100 : 1);
  const last = lightWheels.get(target);
  const sum = last && now - last.time < 210 && last.sum * amount > 0 ? last.sum + amount : amount;
  const step = Math.abs(sum) >= 45;
  lightWheels.set(target, { time: now, sum: step ? 0 : sum });
  if (!step) return;
  const level = getZoomLevel(target);
  if ((sum < 0 && level >= 4) || (sum > 0 && level <= -3)) return;
  void commands.executeCommand(sum < 0 ? 'workbench.action.zoomIn' : 'workbench.action.zoomOut').catch(onUnexpectedError);
}

function installLightWheel(host) {
  const attach = (target, store) => {
    const handle = event => {
      if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      lightWheel(target, host.commandService, event.deltaY, event.deltaMode);
    };
    target.addEventListener('wheel', handle, { capture: true, passive: false });
    store.add(toDisposable(() => target.removeEventListener('wheel', handle, true)));
  };
  attach(mainWindow, host._register(new DisposableStore()));
  host._register(onDidRegisterWindow(({ window: target, disposables }) => attach(target, disposables)));
}

CommandsRegistry.registerCommand('xynapseLight.homeWheel', (accessor, delta, mode) => {
  lightWheel(getActiveWindow(), accessor.get(ICommandService), delta, mode);
});

// Use the editor's font zoom so line heights and glyph positions scale together.
function installLightTextSize(part) {
  const key = 'xynapseLight.textZoom';
  const group = append(part.rightContent, $('div.light-text-size'));
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Размер текста программы');
  function button(label, title, apply) {
    const element = append(group, $('button'));
    element.type = 'button';
    element.textContent = label;
    element.setAttribute('aria-label', title);
    part._register(getBaseLayerHoverDelegate().setupManagedHover(getDefaultHoverDelegate('mouse'), element, title));
    part._register(addDisposableListener(element, 'mousedown', e => e.preventDefault()));
    part._register(addDisposableListener(element, 'click', e => {
      e.stopPropagation();
      apply(EditorZoom.getZoomLevel());
    }));
    return element;
  }
  const smaller = button('', 'Уменьшить текст программы', n => EditorZoom.setZoomLevel(n - 1));
  const normal = button('100%', 'Вернуть обычный размер текста. Ctrl + колесо мыши меняет масштаб всего окна.', () => EditorZoom.setZoomLevel(0));
  const larger = button('', 'Увеличить текст программы', n => EditorZoom.setZoomLevel(n + 1));
  smaller.classList.add('codicon', 'codicon-remove');
  larger.classList.add('codicon', 'codicon-add');
  normal.setAttribute('aria-live', 'polite');
  const display = level => {
    const percent = Math.round(100 + level * 10) + '%';
    normal.textContent = percent;
    normal.setAttribute('aria-label', 'Размер текста ' + percent + '. Вернуть обычный размер');
    smaller.disabled = level <= -3;
    larger.disabled = level >= 10;
  };
  if (!part.isAuxiliary) {
    const saved = part.storageService.getNumber(key, 0, 0);
    if (Number.isInteger(saved) && saved >= -5 && saved <= 20) EditorZoom.setZoomLevel(saved);
  }
  display(EditorZoom.getZoomLevel());
  part._register(EditorZoom.onDidChangeZoomLevel(level => {
    display(level);
    if (!part.isAuxiliary) part.storageService.store(key, level, 0, 1);
  }));
}

// Native editor actions stay in the original tab strip. Selecting a language
// switches documents. It never rewrites the language of a populated buffer.
{
  MenuRegistry.appendMenuItem(MenuId.GlobalActivity, {
    command: { id: 'xynapseLight.settings', title: 'Настройки Light…' },
    group: '1_command', order: 0
  });
  const languages = new MenuId('XynapseLightLanguages');
  const run = new MenuId('XynapseLightRun');
  const track = ContextKeyExpr.has('xynapseLight.track');
  const running = ContextKeyExpr.has('xynapseLight.running');
  const ready = ContextKeyExpr.not('xynapseLight.busy');
  MenuRegistry.appendMenuItem(MenuId.EditorTitle, {
    submenu: languages, isSelection: true, title: 'Выбрать язык',
    when: track, group: 'navigation', order: 0.1
  });
  let order = 0;
  for (const [id, label] of __XY_LANGUAGES__) {
    const command = 'xynapseLight.choose.' + id;
    CommandsRegistry.registerCommand(command, accessor =>
      accessor.get(ICommandService).executeCommand('xynapseLight.language', id));
    MenuRegistry.appendMenuItem(languages, {
      command: { id: command, title: label, toggled: ContextKeyExpr.equals('xynapseLight.track', id) },
      group: 'languages', order: ++order
    });
  }
  const kumir = ContextKeyExpr.equals('xynapseLight.track', 'kumir');
  const actors = new MenuId('XynapseLightActors');
  MenuRegistry.appendMenuItem(MenuId.EditorTitle, {
    submenu: actors, isSelection: true, title: 'Исполнитель',
    when: kumir, group: 'navigation', order: 0.15
  });
  for (const [id, label] of [['none', 'Без исполнителя'], ['robot', 'Робот'],
    ['turtle', 'Черепаха'], ['draftsman', 'Чертёжник']]) {
    const command = 'xynapseLight.actor.' + id;
    CommandsRegistry.registerCommand(command, accessor =>
      accessor.get(ICommandService).executeCommand('xynapseLight.selectActor', id));
    MenuRegistry.appendMenuItem(actors, {
      command: { id: command, title: label, toggled: ContextKeyExpr.equals('xynapseLight.actor', id) },
      group: 'actors', order: ++order
    });
  }
  MenuRegistry.appendMenuItem(actors, {
    command: { id: 'xynapseLight.kumirExternal', title: 'Все исполнители…', precondition: ready },
    group: 'actors', order: ++order
  });
  const python = ContextKeyExpr.equals('xynapseLight.track', 'python');
  const debug = ContextKeyExpr.equals('xynapseLight.pythonSession', 'debug');
  const repl = ContextKeyExpr.equals('xynapseLight.pythonSession', 'repl');
  const paused = ContextKeyExpr.has('xynapseLight.paused');
  const session = ContextKeyExpr.has('xynapseLight.pythonSession');
  // The main action stays Run even if the last menu choice was Stop.
  MenuRegistry.appendMenuItem(MenuId.EditorTitle, {
    submenu: run, isSplitButton: true, title: 'Параметры запуска',
    when: track, group: 'navigation', order: 0.2
  });
  for (const [i, command] of [
    { id: 'xynapseLight.run', title: 'Запустить', tooltip: 'Запустить программу', precondition: ready },
    { id: 'xynapseLight.output', title: 'Показать результат', precondition: running },
    { id: 'xynapseLight.stop', title: 'Остановить программу', precondition: running }
  ].entries()) MenuRegistry.appendMenuItem(run, {
    command, group: '1_program', order: i + 1,
    when: i ? ContextKeyExpr.or(running, python.negate()) : undefined
  });
  const action = (id, title, when, index, precondition = ready, toggled) =>
    MenuRegistry.appendMenuItem(run, {
      command: { id: 'xynapseLight.' + id, title, precondition, toggled },
      group: '2_python', order: index, when
    });
  action('step', 'Запустить по шагам', ContextKeyExpr.and(python, session.negate()), 1);
  action('step', 'Следующий шаг', debug, 2, paused);
  action('resumeProgram', 'Продолжить до конца', debug, 3, paused);
  action('variables', 'Переменные', session, 4, ready, ContextKeyExpr.has('xynapseLight.variables'));
  action('repl', 'Консоль Python', ContextKeyExpr.and(python, repl.negate()), 5);
  action('restartRepl', 'Перезапустить консоль', repl, 6);
  action('packages', 'Установить библиотеку…', python, 7);
  action('importModule', 'Подключить библиотеку из файла…', ContextKeyExpr.or(
    ...['javascript', 'typescript', 'cpp'].map(id => ContextKeyExpr.equals('xynapseLight.track', id))), 9);
  action('actorPanel', 'Поле исполнителя', kumir, 1);
  action('openField', 'Открыть обстановку Робота…', kumir, 2);
  action('saveField', 'Сохранить обстановку как…', ContextKeyExpr.and(kumir, ContextKeyExpr.equals('xynapseLight.actor', 'robot')), 3);
  action('kumirCheck', 'Проверить в КуМир 2', kumir, 4);
  action('kumirExternal', 'Открыть в КуМир 2…', kumir, 5);
  action('kumirTeacher', 'КуМир 2 для учителя…', kumir, 6);
  MenuRegistry.appendMenuItem(run, {
    command: { id: 'xynapseLight.settings', title: 'Настройки Light…' },
    group: '3_tools', order: 2
  });
  MenuRegistry.appendMenuItem(run, {
    command: { id: 'xynapseLight.terminal', title: 'Открыть терминал' },
    group: '3_tools', order: 1
  });
}

// Coalesce context updates while either of the two editor menus is open.
// Tab changes and disposal still rebuild the toolbar immediately.
function observeLightActions(control, actions) {
  const disposables = control.editorActionsDisposables;
  let deferred;
  const refresh = () => {
    if (deferred) return;
    const root = control.editorActionsToolbar?.getElement();
    const expanded = root?.querySelector(
      '[aria-expanded="true"]:is([aria-label="Выбрать язык"], [aria-label="Исполнитель"], [aria-label="Параметры запуска"])'
    );
    if (!expanded) return control.updateEditorActionsToolbar();
    deferred = new MutationObserver(() => {
      if (expanded.getAttribute('aria-expanded') === 'true') return;
      deferred.disconnect();
      deferred = undefined;
      if (expanded.isConnected) refresh();
    });
    deferred.observe(expanded, { attributes: true, attributeFilter: ['aria-expanded'] });
  };
  disposables.add(toDisposable(() => deferred?.disconnect()));
  disposables.add(actions.onDidChange(refresh));
}

// An ordinary standalone program follows the same preference as a blank
// window. Never add a file or directory to the list of trusted locations.
async function lightStandaloneProgram(service, uri) {
  const env = service.environmentService;
  if (service.workspaceService.getWorkbenchState() !== 1 /* EMPTY */ ||
      env.remoteAuthority || env.configuration?.lightRestricted ||
      !service.configurationService.getValue(WORKSPACE_TRUST_EMPTY_WINDOW) ||
      service.configurationService.getValue(WORKSPACE_TRUST_UNTRUSTED_FILES) === 'newWindow' ||
      uri?.scheme !== 'file' || uri.authority || uri.query || uri.fragment ||
      !(isWindows ? /^\/[a-z]:\/[^:]+$/i.test(uri.path) : /^\/[^/]/.test(uri.path)) ||
      !__XY_PROGRAM_SUFFIXES__.includes(uri.path.slice(uri.path.lastIndexOf('.') + 1).toLowerCase())) return false;

  try {
    const file = await service.fileService.stat(uri);
    if (!file.isFile || file.isSymbolicLink) return false;
  } catch {
    return false;
  }
  if (!isWindows) return true;
  // An Internet zone marker, or inability to check it, keeps normal trust rules.
  try {
    await service.fileService.stat(uri.with({ path: uri.path + ':Zone.Identifier' }));
    return false;
  } catch (error) {
    return toFileSystemProviderErrorCode(error) === FileSystemProviderErrorCode.FileNotFound;
  }
}

// A new document has no file until the student first saves or runs it.
// The host creates it with exclusive access. Promote only that exact text.
CommandsRegistry.registerCommand('xynapseLight.saveDraft', async (accessor, original, path) => {
  const source = URI.revive(original);
  const target = URI.revive(path);
  const editors = accessor.get(IEditorService);
  const files = accessor.get(IFileService);
  const resolver = accessor.get(ITextEditorService);
  const textFiles = accessor.get(ITextFileService);
  const trust = accessor.get(IWorkspaceTrustManagementService);
  const input = editors.activeEditor;
  const editor = editors.activeTextEditorControl;
  const pane = editors.activeEditorPane;
  const model = editor?.getModel?.();
  if (!trust.isWorkspaceTrusted() || source?.scheme !== 'untitled' || target?.scheme !== 'file' ||
      target.authority || target.query || target.fragment || !/\.(py|js|ts|cpp|sql|html|kum)$/i.test(target.path) ||
      source.toString() !== input?.resource?.toString() || source.toString() !== model?.uri?.toString()) return;
  const draft = textFiles.untitled.get(source);
  if (!draft || draft.textEditorModel !== model) return;
  const ver = model.getVersionId();
  const [replacement, content] = await Promise.all([
    resolver.resolveTextEditor({ resource: target }), files.readFile(target)
  ]);
  const written = content.value.toString();
  const expected = () => (/\.kum$/i.test(target.path) ? '\uFEFF' : '') + model.getValue();
  if (!replacement || editors.activeEditor !== input || editors.activeEditorPane !== pane ||
      model.isDisposed() || model.getVersionId() !== ver || written !== expected() ||
      editors.isOpened({ resource: target, typeId: replacement.typeId })) return;
  await editors.replaceEditors([{
    editor: input, replacement, forceReplaceDirty: true,
    options: { pinned: true, viewState: editor.saveViewState?.() }
  }], pane.group);
  if (editors.activeEditor?.resource?.toString() !== target.toString()) return;
  // Follow the normal Save As lifecycle. A dirty working copy left behind
  // here would be reopened by the workbench after its tab was replaced.
  if (textFiles.untitled.get(source) === draft && !model.isDisposed()) {
    if (model.getVersionId() !== ver || written !== expected()) return;
    await draft.revert();
    textFiles.untitled.notifyDidSave(source, target);
  }
  return target;
});
