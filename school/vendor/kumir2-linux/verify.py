"""Offline smoke tests for packaged executables and original classroom data."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
import sys
import xml.etree.ElementTree as ET

root = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parents[1]
resources = root / "share/kumir2"
practice = resources / "courses/practicum"
for tool in ("classic", "teacher", "ide", "bc", "run", "xrun", "checkcourse", "courseeditor"):
    assert os.access(root / "bin" / ("kumir2-" + tool), os.X_OK), tool
for plugin in ("ActorRobot", "ActorTurtle", "ActorDraw", "CoreGUI", "CourseManager", "KumirAnalizer"):
    assert (root / "lib/kumir2/plugins" / ("lib" + plugin + ".so")).is_file(), plugin
for part in ("ActorRobot", "KumirAnalizer", "Editor", "CoreGUI"):
    assert (resources / "translations" / (part + "_ru.qm")).is_file(), part
course = ET.parse(practice / "practicum.kurs.xml")
fields = sorted(practice.rglob("*.fil"))
assert all((practice / item.text).is_file() for item in course.iter("ENV"))
assert len(fields) == 74, len(fields)
assert (resources / "userdocs/ActorRobot.xml").is_file()
print("Course XML parsed,", len(fields), "Robot fields,", len(list(course.iter("T"))), "course nodes")

def run(tool, *args, status=0, text=""):
    proc = subprocess.run([root / "bin" / ("kumir2-" + tool), "--pipe", *args],
                          cwd=folder, encoding="utf-8", input=text, capture_output=True,
                          env=env, timeout=15)
    assert proc.returncode == status, (tool, args, proc.returncode, proc.stdout, proc.stderr)
    return proc.stdout, proc.stderr

with TemporaryDirectory(prefix="КуМир 7А ") as work:
    folder = Path(work)
    env = dict(os.environ, HOME=work, XDG_CONFIG_HOME=work, LANG="C.UTF-8", LC_ALL="C.UTF-8")
    for inherited in ("DISPLAY", "WAYLAND_DISPLAY", "LD_LIBRARY_PATH", "QT_PLUGIN_PATH"):
        env.pop(inherited, None)
    def compile_kum(name, source, encoding="utf-8", status=0):
        path = folder / (name + ".kum")
        path.write_bytes(source.encode(encoding))
        kod = folder / (name + ".kod")
        output, error = run("bc", "--out=" + str(kod), path, status=status)
        if status:
            return error
        assert kod.is_file() and not error, (name, output, error)
        return kod

    program = 'алг\nнач\n цел а\n ввод а\n вывод "Число ", а*2, нс\nкон\n'
    for codec in ("utf-8", "utf-8-sig", "utf-16", "utf-16-le"):
        kod = compile_kum("Мой код " + codec, program, codec)
        assert run("run", kod, text="21\n") == ("Число 42\n", "")
    bad = compile_kum("Ошибка", "алг\nнач\nвывод неизвестное\nкон\n", status=1)
    assert "Ошибка.kum:3:" in bad and "Имя не объявлено" in bad, bad
    print("Compiler, UTF-8 with and without BOM, UTF-16, old UTF-16LE, stdin, clean stderr, Russian diagnostics OK")

    robot = compile_kum("Робот", 'использовать Робот\nалг\nнач\nвывод температура, нс\n'
                        'если справа свободно то\n вправо\n закрасить\n вывод "направо ", температура, нс\n'
                        'иначе\n вывод "стена", нс\nвсе\nкон\n')
    source = folder / "Обстановка Робота.fil"
    result = folder / "След Робота.fil"
    for initial, expected in (
        ("3 1\n0 0\n0 0 0 0 0 12 Ё $ 1\n1 0 0 0 0 15 $ Ы 1\n", "12\nнаправо 15\n"),
        ("2 1\n0 0\n1 0 1 0 0 1 $ $ 0\n", "0\nстена\n"),
        ("1 1\n0 0\n", "0\nстена\n"),
        ("4 3\n3 2\n3 2 0 0 0 -273 $ $\n", "-273\nстена\n")
    ):
        source.write_text(initial, encoding="utf-8")
        text, error = run("xrun", "--field=" + str(source), "--robotdump=" + str(result), robot)
        assert text == expected and not error, (text, error, initial)
        dump = result.read_text(encoding="utf-8")
        if "Ё" in initial:
            assert "Ё $ 1" in dump and "$ Ы 1" in dump and "\n1 0 0 1 " in dump, dump
        assert source.read_text(encoding="utf-8") == initial
    print("Robot, left and right edges, reverse wall, Cyrillic field symbols, temperature and paint OK")
