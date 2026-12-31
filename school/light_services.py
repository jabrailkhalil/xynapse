"""Keep static grammars and icons, gate optional language servers at activation."""
from workbench import read, write

SERVICES = {
    "typescript-language-features": "./dist/extension",
    "html-language-features": "./client/dist/node/htmlClientMain",
    "css-language-features": "./client/dist/node/cssClientMain",
    "json-language-features": "./client/dist/node/jsonClientMain",
    "emmet": "./dist/node/emmetNodeMain",
}


def install_services(app):
    extensions = app / "extensions"
    for name, module in SERVICES.items():
        root = extensions / name
        manifest = read(root / "package.json")
        # HTML/CSS/JSON clients test main for "/dist/" to locate their servers.
        wrapper = "./dist/light-entry.cjs"
        (root / "dist").mkdir(exist_ok=True)
        if manifest["main"] not in (module, wrapper) or not (root / (module + ".js")).is_file():
            raise ValueError(f"Unknown built-in language service: {name}")
        manifest["main"] = wrapper
        if name == "emmet":
            manifest["activationEvents"] = ["onCommand:emmet.expandAbbreviation", "onLanguage:html", "onLanguage:css"]
        write(root / "package.json", manifest)
        (root / wrapper).write_text(
            "'use strict';\n"
            "const vscode = require('vscode');\n"
            "const { economy } = require('../../xynapse-school/preferences');\n"
            "let service;\n"
            "exports.activate = context => {\n"
            "  if (economy(vscode)) return;\n"
            f"  service = require('../{module[2:]}');\n"
            "  return service.activate(context);\n"
            "};\n"
            "exports.deactivate = () => service?.deactivate?.();\n", encoding="utf-8", newline="\n")

    # Use the pre-generated icon definitions. Never regenerate the theme or
    # write to an administrator-owned install directory on student startup.
    theme = extensions / "material-icon-theme"
    manifest = read(theme / "package.json")
    manifest["contributes"] = {"iconThemes": manifest["contributes"]["iconThemes"]}
    for key in ("main", "browser", "activationEvents", "extensionDependencies"):
        manifest.pop(key, None)
    for icon_theme in manifest["contributes"]["iconThemes"]:
        icon_theme.pop("_watch", None)
    write(theme / "package.json", manifest)
    icons = theme / "dist/material-icons.json"
    config = read(icons)
    config["iconDefinitions"]["kumir"] = {"iconPath": "./../icons/kumir.svg"}
    config["languageIds"]["kumir"] = config["fileExtensions"]["kum"] = "kumir"
    write(icons, config)
    (theme / "icons/kumir.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
        '<rect x="2" y="2" width="20" height="20" rx="5" fill="#ffb2c9"/>'
        '<path d="M8 6v12m0-6h3l5-6m-5 6 5 6" fill="none" stroke="#561632" stroke-width="2.2"/>'
        '</svg>\n', encoding="utf-8", newline="\n")
