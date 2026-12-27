"""Edition-specific changes to the checksum-pinned Xynapse 1.108.1 distribution."""
import base64
import hashlib
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP_ID = "{{BCF0F19C-3236-4051-A6D5-89C113D7D7CA}"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


def replace(text, old, new, count=1):
    if text.count(old) != count:
        raise ValueError(f"Unexpected Xynapse build, could not match {old[:90]}")
    return text.replace(old, new)


def omit(text, start, end):
    if text.count(start) != 1:
        raise ValueError(f"Ambiguous component: {start}")
    left = text.index(start)
    return text[:left] + text[text.index(end, left):]


def register_defaults(text, registry):
    # The desktop distribution only reads options.configurationDefaults on
    # web builds. Register Light defaults before services load user settings.
    marker = f"Registry.add(Extensions{registry}.Configuration, configurationRegistry);"
    return replace(text, marker, marker + "\nconfigurationRegistry.registerDefaultConfigurations("
                   "[{ overrides: product_default.configurationDefaults }]);")


def remove_assistant(out):
    main = out / "main.js"
    text = main.read_text("utf-8")
    text = omit(text, 'if (!process.env["NODE_EXTRA_CA_CERTS"]) {', 'mark("code/willLoadMainBundle"')
    text = omit(text, '  if (!process.env["XYNAPSE_GLOBAL_DIR"]) {', '}\nprotocol3.registerSchemesAsPrivileged')
    # The base initializes an Electron-specific update cache even without a
    # configured update endpoint. Leave that cache untouched in this edition.
    text = replace(text, 'this.environmentMainService.isBuilt && !hasGitHubUpdateConfig(this.productService)',
                   'this.environmentMainService.isBuilt && this.productService.updateUrl && !hasGitHubUpdateConfig(this.productService)')
    # Lessons remain in local editor history, not in the Windows taskbar.
    text = replace(text, '              if (isWindows2 && recent.fileUri.scheme === Schemas.file) {\n'
                         '                app7.addRecentDocument(recent.fileUri.fsPath);\n              }\n', '')
    text = omit(text, '        await this.updateWindowsJumpList();', '      }\n      async updateWindowsJumpList()')
    text = register_defaults(text, 2)
    main.write_text(text, encoding="utf-8", newline="\n")

    desktop = out / "vs/workbench/workbench.desktop.main.js"
    text = desktop.read_text("utf-8")
    # Retire Xynapse's private profile, account submenu and assistant actions.
    # Keep upstream account services and the user-controlled visibility setting.
    text = omit(text, "// out-build/vs/workbench/services/xynapseProfile/common/xynapseProfilePaths.js",
                "// out-build/vs/editor/common/services/markerDecorationsService.js")
    text = omit(text, "// out-build/vs/workbench/contrib/xynapseProfile/common/xynapseConfigCrypto.js",
                "// out-build/vs/platform/extensionManagement/common/configRemotes.js")
    text = omit(text, '    await super.resolveMainMenuActions(accountsMenu, disposables);\n    const menus = [];\n    const xynapseProfile',
                '    return menus;')
    text = replace(text, '    return menus;\n  }\n  async resolveContextMenuActions(disposables) {\n    const actions = await super.resolveContextMenuActions',
                   '    return super.resolveMainMenuActions(accountsMenu, disposables);\n  }\n  async resolveContextMenuActions(disposables) {\n    const actions = await super.resolveContextMenuActions')
    text = replace(text, '// out-build/vs/workbench/services/xynapseProfile/common/xynapseProfile.js\n'
                         'var IXynapseProfileService = createDecorator("xynapseProfileService");\n', '')
    text = replace(text, ', xynapseProfileService)', ')', 3)
    text = replace(text, '    this.xynapseProfileService = xynapseProfileService;\n', '')
    for index in (19, 20):
        text = replace(text, f',\n  __param({index}, IXynapseProfileService)', '')
    text = replace(text, 'return storageService.getBoolean(AccountsActivityActionViewItem.ACCOUNTS_VISIBILITY_PREFERENCE_KEY, 0, true);',
                   'return storageService.getBoolean(AccountsActivityActionViewItem.ACCOUNTS_VISIBILITY_PREFERENCE_KEY, 0, false);')
    text = omit(text, 'MenuRegistry.appendMenuItem(MenuId.CommandCenter, {\n  submenu: MenuId.ChatTitleBarMenu,',
                'async function handleCurrentEditingSession(')
    text = replace(text, "registerWorkbenchContribution2(\n  CopilotTitleBarMenuRendering.ID,\n"
                         "  CopilotTitleBarMenuRendering,\n  2\n  /* WorkbenchPhase.BlockRestore */\n);\n", "")
    text = replace(text, 'id: "xynapse.openAssistant"', 'id: "xynapseLight.start"')
    text = replace(text, 'command:xynapse.xynapseGUIView.focus', 'command:xynapseLight.home')
    text = replace(text, 'description: localize(14532, null),\n    icon: Codicon.commentDiscussion,',
                   'description: localize(14532, null),\n    icon: Codicon.book,')
    for orphan in ("xynapseProfileService", "IXynapseProfileService", "CopilotTitleBarMenuRendering",
                   "xynapse.titlebar", "xynapse-assistant", "xynapse.xynapseGUIView"):
        if orphan in text:
            raise ValueError(orphan)
    # Preserve commands and manual pinning, but start with Files and Search.
    advanced = '["workbench.view.scm", "workbench.view.debug", "workbench.view.extensions"]'
    text = replace(text, 'this.createCompositeBarItem(id2, name, order, true, true)',
                   f'this.createCompositeBarItem(id2, name, order, !{advanced}.includes(id2), true)')
    text = replace(text, 'if (!cachedViewContainer) {\n        this.compositeBar.pin(viewContainer5.id);',
                   'if (!cachedViewContainer && !' + advanced + '.includes(viewContainer5.id)) {\n'
                   '        this.compositeBar.pin(viewContainer5.id);')
    text = register_defaults(text, 4)
    desktop.write_text(text, encoding="utf-8", newline="\n")


def localize(out, translation):
    """Match the pinned MIT localization pack by module/key, retaining valid placeholders."""
    ru = read(translation)["contents"]
    keys = [(module, item["key"] if isinstance(item, dict) else item)
            for module, items in read(out / "nls.keys.json") for item in items]
    target = out / "nls.messages.json"
    messages = read(target)
    count = 0
    for i, ((module, key), default) in enumerate(zip(keys, messages, strict=True)):
        localized = ru.get(module, {}).get(key)
        if not localized or not default:
            continue
        def placeholders(text):
            return set(re.findall(r"\{\d+\}", text))
        if placeholders(default) != placeholders(localized):
            continue
        messages[i] = localized
        count += 1
    messages[14439] = "Открой урок и запусти первую программу."
    messages[14531] = "Открыть уроки"
    messages[14532] = "Выбери язык и задание для самостоятельной работы."
    messages[5846] = "Для работы с уроками вход не нужен."
    messages[3935] = "Уроки"
    print(f"Russian UI resources: {count} of {len(keys)}", flush=True)
    write(target, messages)


def configure(app, translations):
    product = read(app / "product.json")
    if product["version"] != "1.108.1":
        raise ValueError("This overlay is for Xynapse 1.108.1")
    product.pop("githubUpdate")
    for key in ("win32arm64AppId", "win32arm64UserAppId", "darwinProfileUUID", "darwinProfilePayloadUUID"):
        product.pop(key, None)
    product.update(
        nameShort="Xynapse Light", nameLong="Xynapse Light", applicationName="xynapse-light",
        dataFolderName=".xynapse-light", portable="xynapse-light-portable-data",
        urlProtocol="xynapse-light", openToWelcomeMainPage=False,
        win32MutexName="xynapse-light", win32DirName="Xynapse Light",
        win32NameVersion="Xynapse Light", win32RegValueName="XynapseLight",
        win32ShellNameShort="X&ynapse Light", win32AppUserModelId="Xynapse.Light",
        win32x64AppId=APP_ID, win32x64UserAppId=APP_ID, linuxIconName="xynapse-light",
        darwinBundleIdentifier="com.xynapse.light",
        serverApplicationName="xynapse-light-server", serverDataFolderName=".xynapse-light-server",
        tunnelApplicationName="xynapse-light-tunnel", win32TunnelMutex="xynapse-light-tunnel",
        win32TunnelServiceMutex="xynapse-light-tunnelservice", enableTelemetry=False,
        configurationDefaults=read(HERE / "defaults.json"),
    )
    theme_root = app / "extensions/theme-defaults"
    themes = read(theme_root / "package.json")
    themes["contributes"]["themes"].append({
        "id": "Xynapse Orbit", "label": "Orbit", "uiTheme": "vs-dark", "path": "./themes/orbit.json"
    })
    write(theme_root / "package.json", themes)
    write(theme_root / "themes/orbit.json", read(HERE / "orbit.json"))
    package = read(app / "package.json")
    package["name"] = "XynapseLight"
    write(app / "package.json", package)
    out = app / "out"
    remove_assistant(out)
    localize(out, translations)
    # Keep the standard integrity check on the shipping workbench files.
    for name in product["checksums"]:
        digest = hashlib.sha256((out / name).read_bytes()).digest()
        product["checksums"][name] = base64.b64encode(digest).decode().rstrip("=")
    write(app / "product.json", product)
