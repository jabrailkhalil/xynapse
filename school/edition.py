"""Keep Light 1.108.1 layout and register its file and language actions."""
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile

from workbench import HERE, read, write, replace
from localization import install_language, translate_core
from light_modules import keep_file
from light_services import install_services

PRIOR = "Xynapse-Light-portable-win32-x64-1.108.1.zip"
PRIOR_HASH = "3abb7c5857e000fe552be0e1820ac0a3182902659756b715ad966a3f2fb8d041"
BUNDLE = "resources/app/out/vs/workbench/workbench.desktop.main."


def previous(path, stage, refresh=False):
    with path.open("rb") as stream:
        h = sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    if h.hexdigest() != PRIOR_HASH:
        raise ValueError(f"Expected original {PRIOR}")
    if not refresh:
        stage.mkdir(parents=True, exist_ok=False)
    with ZipFile(path) as source:
        for entry in source.infolist():
            if entry.is_dir() or not keep_file(entry.filename):
                continue
            if entry.filename.startswith(("data/", "resources/app/extensions/xynapse-school/")):
                continue
            if refresh and entry.filename not in (BUNDLE + 'js', BUNDLE + 'css', 'resources/app/product.json',
                    'resources/app/out/main.js', 'resources/app/out/nls.messages.json',
                    'resources/app/out/vs/workbench/api/node/extensionHostProcess.js',
                    'resources/app/out/vs/code/electron-utility/sharedProcess/sharedProcessMain.js'):
                continue
            source.extract(entry, stage)


def apply(stage, version):
    app = stage / "resources/app"
    product = read(app / "product.json")
    package = read(app / "package.json")
    if product["applicationName"] != "xynapse-light" or product["version"] != "1.108.1":
        raise ValueError("This overlay expects Xynapse Light 1.108.1")
    product["configurationDefaults"] = read(HERE / "defaults.json")
    product["version"] = package["version"] = version
    # Older portable releases may still be open when previewing this build.
    # The installer uses Windows Restart Manager, not a shared AppMutex.
    product["win32MutexName"] = f"xynapse-light-{version}"
    write(app / "package.json", package)
    messages = app / 'out/nls.messages.json'
    ru = read(messages)
    translate_core(ru)
    ru[14439] = "Создайте или откройте файл."
    ru[14531] = "Открыть начальную страницу"
    ru[14532] = "Создать файл или открыть существующий."
    ru[5846] = "Вход в учётную запись не требуется."
    ru[3935] = "Начало"
    ru[14729] = "Вы доверяете авторам этих файлов?"
    ru[14736] = "Программы могут менять ваши файлы. Если сомневаетесь, нажмите «Отмена». [Подробнее](https://aka.ms/vscode-workspace-trust)"
    ru[14757] = "Ограниченный режим. Запуск программ отключён."
    write(messages, ru)
    source = (HERE / 'file-actions.js').read_text('utf-8')
    data = subprocess.check_output([
        'node', '-p', "JSON.stringify(require('./extension/home.js').languages.map(([id, label]) => [id, label]))"
    ], cwd=HERE).decode('utf-8')
    source = replace(source, '__XY_LANGUAGES__', json.dumps(json.loads(data), ensure_ascii=False))
    suffixes = subprocess.check_output([
        'node', '-p', "JSON.stringify(require('./extension/documents.js').suffixes)"
    ], cwd=HERE).decode('utf-8')
    source = replace(source, '__XY_PROGRAM_SUFFIXES__', json.dumps(json.loads(suffixes)))
    # Keep an explicit "open in restricted mode" decision when the workbench
    # asks the native host to open an isolated file window.
    main = app / 'out/main.js'
    native = replace(main.read_text('utf-8'),
                     '            cli: this.environmentMainService.args,\n            forceNewWindow: options.forceNewWindow,',
                     '            cli: options.lightRestricted ? { ...this.environmentMainService.args, lightRestricted: true } : this.environmentMainService.args,\n'
                     '            forceNewWindow: options.forceNewWindow,')
    native = install_language(app, native)
    install_services(app)
    subprocess.run(["node", "--check", app / 'out/vs/workbench/api/node/extensionHostProcess.js'], check=True)
    main.write_text(native, encoding='utf-8', newline='\n')
    subprocess.run(["node", "--check", main], check=True)
    js = stage / (BUNDLE + "js")
    code = js.read_text('utf-8')
    code = replace(code, '&& this._hasHadInput && !TERMINAL_CREATION_COMMANDS.includes(resolveResult.commandId)',
                   '&& this._hasHadInput && !resolveResult.commandId?.startsWith("xynapseLight.") '
                   '&& !TERMINAL_CREATION_COMMANDS.includes(resolveResult.commandId)')
    # Keep English aliases searchable without showing a second row in Russian.
    code = replace(code, 'showAlias: !Language.isDefaultVariant(),',
                   'showAlias: language !== "ru" && !Language.isDefaultVariant(),')
    code = replace(code, '{ forceNewWindow: true, diffMode, mergeMode });',
                   '{ forceNewWindow: true, diffMode, mergeMode, lightRestricted: true });')
    # A single local program uses the empty-window preference. Saved decisions,
    # explicit restrictions, workspaces, folders, diff and merge remain native.
    code = replace(code, '    const workspaceUris = this.workspaceService.getWorkspace().folders.map((f) => f.uri);',
                   '''    this._lightStandalone = this._storedTrustState.isEmptyWorkspaceTrusted === void 0 &&
      filesToOpen.length === 1 && this.environmentService.filesToOpenOrCreate?.length === 1 &&
      await lightStandaloneProgram(this, filesToOpen[0].fileUri);
    const workspaceUris = this.workspaceService.getWorkspace().folders.map((f) => f.uri);''')
    code = replace(code, '      if (this._canonicalStartupFiles.length) {',
                   '      if (this._canonicalStartupFiles.length && !this._lightStandalone) {')
    code = replace(code, '    const openFilesTrustInfo = await Promise.all(uris.map((uri) => this.workspaceTrustManagementService.getUriTrustInfo(uri)));',
                   '''    if (uris.length === 1 && await lightStandaloneProgram(this.workspaceTrustManagementService, uris[0])) return 1;
    const openFilesTrustInfo = await Promise.all(uris.map((uri) => this.workspaceTrustManagementService.getUriTrustInfo(uri)));''')
    code = replace(code, '    this.configuredWindowZoomLevel = this.resolveConfiguredWindowZoomLevel();\n    this.registerListeners();',
                   '    this.configuredWindowZoomLevel = this.resolveConfiguredWindowZoomLevel();\n    installLightWheel(this);\n    this.registerListeners();')
    code = replace(code, '      this.actionToolBarElement = append(this.rightContent, $("div.action-toolbar-container"));',
                   '      installLightTextSize(this);\n      this.actionToolBarElement = append(this.rightContent, $("div.action-toolbar-container"));')
    # Give the native selection control an accessible name. Anchor its popup
    # to the window so the editor tab strip cannot clip the language rows.
    code = replace(code, 'ariaLabel: action.tooltip, optionsAsChildren: true, useCustomDrawn:',
                   'ariaLabel: ["XynapseLightLanguages", "XynapseLightActors"].includes(action.item.submenu.id) ? action.label : action.tooltip, '
                   'optionsAsChildren: !["XynapseLightLanguages", "XynapseLightActors"].includes(action.item.submenu.id), useCustomDrawn:')
    code = replace(code, '  setTitle(title) {\n    if (!this._hover && title)',
                   '  setTitle(title) {\n    if (this.selectBoxOptions.ariaLabel === "Выбрать язык") title = "Выбрать язык программы";\n    if (!this._hover && title)')
    # Editor context changes as focus enters a menu. A toolbar refresh at
    # that point destroys the focused control before a pupil can pick a row.
    code = replace(code, 'this.editorActionsDisposables.add(editorActions.onDidChange(() => this.updateEditorActionsToolbar()));',
                   'observeLightActions(this, editorActions);')
    # A provider may resolve an ephemeral untitled URI after the tab closes.
    # The TypeScript service can round-trip Untitled-1 through /Untitled-1
    # once it has forgotten the editor. Keep the requested URI and avoid a
    # dirty file association for either form. Paths in folders stay bound.
    code = replace(code, '    const model = this._textFileService.untitled.create({\n      associatedResource,',
                   r'''    const generated = associatedResource?.scheme === Schemas.untitled &&
      !associatedResource.authority && !associatedResource.query && !associatedResource.fragment &&
      /^\/?Untitled-\d+$/.test(associatedResource.path);
    const model = this._textFileService.untitled.create({
      ...(generated ? { untitledResource: associatedResource } : { associatedResource }),''')
    code = replace(code, '    this._proxy.$acceptDirtyStateChanged(resource, true);',
                   '    this._proxy.$acceptDirtyStateChanged(resource, model.isDirty());')
    code = replace(code, '    icon: Codicon.book,\n    when: "!isWeb",\n    content: {\n      type: "startEntry",\n      command: "command:xynapseLight.home"',
                   '    icon: Codicon.home,\n    when: "!isWeb",\n    content: {\n      type: "startEntry",\n      command: "command:xynapseLight.home"')
    code = replace(code, '\nexport {\n  main\n};', '\n' + source + '\nexport {\n  main\n};')
    # Keep URI identity and the draft counter while translating its tab label.
    code = replace(code, '      return this.cachedModelFirstLineWords;\n    }\n    return this.labelService.getUriBasenameLabel(this.resource);',
                   r'''      return this.cachedModelFirstLineWords;
    }
    if (!this.hasAssociatedFilePath && /^\/?Untitled-\d+$/.test(this.resource.path)) {
      return this.resource.path.replace(/^\/?Untitled-/, "Черновик ");
    }
    return this.labelService.getUriBasenameLabel(this.resource);''')
    code = replace(code, 'const untitledDescription = untitledModel.resource.path;',
                   r'''const untitledDescription = untitledModel.resource.path.replace(/^\/?Untitled-(\d+)$/, "Черновик $1");''')
    code = replace(code, 'const descriptionCandidate = this.resource.path;',
                   r'''const descriptionCandidate = this.resource.path.replace(/^\/?Untitled-(\d+)$/, "Черновик $1");''')
    js.write_text(code, encoding="utf-8", newline="\n")
    with (stage / (BUNDLE + 'css')).open('a', encoding='utf-8', newline='\n') as style:
        style.write('\n' + (HERE / 'file-actions.css').read_text('utf-8'))
    subprocess.run(["node", "--check", js], check=True)
    for file in product["checksums"]:
        product["checksums"][file] = b64encode(sha256((app / 'out' / file).read_bytes()).digest()).decode().rstrip('=')
    write(app / 'product.json', product)
    tool = HERE / 'node_modules/rcedit/bin/rcedit-x64.exe'
    subprocess.run([tool, stage / 'XynapseLight.exe', '--set-file-version', version,
                    '--set-product-version', version], check=True)
