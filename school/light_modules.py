"""Files shared by both school build paths. Filter archives before extraction."""
from pathlib import Path

# Keep the six classroom languages and the editor's own settings, search and
# themes. TypeScript's compiler lives in the extensions/node_modules directory.
EXTENSIONS = frozenset("""
configuration-editing cpp css css-language-features diff emmet html html-language-features
ini javascript json json-language-features log markdown-basics material-icon-theme
python references-view search-result sql theme-defaults typescript-basics
typescript-language-features xml yaml xynapse-school
""".split())
LOCALES = {'ru.pak', 'en-US.pak'}

# clang -M over the public libc++ headers and common classroom includes,
# supplemented with the C runtime. Keep full libc++ and compiler intrinsics.
HEADERS = set(Path(__file__).with_name('cpp-headers.txt').read_text('utf-8').splitlines())
LIBRARIES = set("""
advapi32 bcrypt c++ c++abi c++experimental gdi32 kernel32 mingw32 mingwex
moldname msvcrt ole32 oleaut32 pthread shell32 ucrt ucrtbase unwind user32
uuid winpthread ws2_32 winmm wininet comdlg32
""".split())


def keep_cpp(name):
    if name.startswith('include/'):
        return name.startswith('include/c++/') or name[8:] in HEADERS
    prefix = 'x86_64-w64-mingw32/lib/'
    if name.startswith(prefix) and name.endswith('.a'):
        item = name[len(prefix):].removeprefix('lib').removesuffix('.a').removesuffix('.dll')
        return item in LIBRARIES
    return True


def keep_file(path):
    if path.startswith('locales/'):
        return path.split('/', 1)[1] in LOCALES
    assets = 'resources/app/extensions/'
    if path.startswith(assets):
        name = path[len(assets):].split('/', 1)[0]
        return name in EXTENSIONS or name == 'node_modules'
    prefix = 'resources/app/school/cpp/'
    return not path.startswith(prefix) or keep_cpp(path[len(prefix):])
