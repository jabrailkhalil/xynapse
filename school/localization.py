"""Russian strings for the pinned Light workbench and its offline extensions."""
from collections import Counter
import json
import re
import subprocess
from workbench import HERE, read, replace, write
from light_modules import EXTENSIONS


def arguments(s):
    return Counter(re.findall(r"\{(?:\d+|[a-zA-Z_]\w*)\}", s))


def translate_core(messages):
    for index, value in read(HERE / 'ru-core.json').items():
        old = messages[int(index)]
        if not old or arguments(old) != arguments(value):
            raise ValueError(f'Inconsistent Russian message {index}')
        messages[int(index)] = value


def install_language(app, native):
    # The Russian workbench already ships as the default. Make sure Electron
    # also tells the extension scanner and host to use the Russian resources.
    native = replace(native, '  process.env["VSCODE_NLS_CONFIG"] = JSON.stringify(nlsConfig);',
                     '''  if (!nlsConfig.languagePack && nlsConfig.resolvedLanguage === "en") {
    nlsConfig.resolvedLanguage = "ru";
  }
  process.env["VSCODE_NLS_CONFIG"] = JSON.stringify(nlsConfig);''')
    sources = read(HERE / 'ru-extensions.json')['extensions']
    sources = {k: v for k, v in sources.items() if k.split('.', 1)[-1] in EXTENSIONS}
    sources['vscode.theme-defaults']['package'].update({
        'darkModernThemeLabel': 'Xynapse', 'description': 'Стандартные светлые и тёмные темы Xynapse.',
        'lightHcColorThemeLabel': 'Светлая с высокой контрастностью',
        'hcColorThemeLabel': 'Тёмная с высокой контрастностью'
    })
    bundle_ids = []
    packages = 0
    count = 0
    for original in sorted((app / 'extensions').glob('*/package.nls.json')):
        manifest = read(original.parent / 'package.json')
        key = manifest['publisher'] + '.' + manifest['name']
        if key not in sources:
            continue
        pack = sources[key]
        strings = {}
        for name, message in read(original).items():
            text = message if isinstance(message, str) else message['message']
            value = pack['package'][name]
            if arguments(text) != arguments(value):
                raise ValueError(f'Inconsistent translation for {key} {name}')
            strings[name] = value
        write(original.with_name('package.nls.ru.json'), strings)
        packages += 1
        count += len(strings)
        if pack.get('bundle'):
            write(original.with_name('bundle.l10n.ru.json'), {'contents': {'bundle': pack['bundle']}})
            bundle_ids.append(key.lower())
    if packages != len(sources):
        raise ValueError(f'Found only {packages} of {len(sources)} localization targets')
    # Resolve relative to the built-in extension itself so moving a portable
    # installation needs no cache file with absolute paths and no downloads.
    host = app / 'out/vs/workbench/api/node/extensionHostProcess.js'
    js = host.read_text('utf-8')
    js = replace(js, '  async initializeLocalizedMessages(extension) {',
                 '  async initializeLocalizedMessages(extension) {\n'
                 '    if (extension.isBuiltin && this.currentLanguage === "ru" && !'
                 + json.dumps(bundle_ids) + '.includes(extension.identifier.value.toLowerCase())) return;')
    js = replace(js, '  async getBundleLocation(extension) {\n    if (extension.isBuiltin) {',
                 '''  async getBundleLocation(extension) {
    if (extension.isBuiltin && this.currentLanguage === "ru") {
      return URI.joinPath(extension.extensionLocation, "bundle.l10n.ru.json");
    }
    if (extension.isBuiltin) {''')
    host.write_text(js, encoding='utf-8', newline='\n')
    # Background maintenance scans built-ins a few seconds after the renderer
    # starts. Its caller can omit the language and replace the localized cache.
    shared = app / 'out/vs/code/electron-utility/sharedProcess/sharedProcessMain.js'
    script = replace(shared.read_text('utf-8'), 'async scanDefaultSystemExtensions(language2) {',
                     'async scanDefaultSystemExtensions(language2 = "ru") {')
    shared.write_text(script, encoding='utf-8', newline='\n')
    subprocess.run(["node", "--check", shared], check=True)
    print(f'Russian localization: {count} labels in {packages} packages and {len(bundle_ids)} runtime bundles')
    return native
