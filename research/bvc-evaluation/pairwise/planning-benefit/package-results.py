"""Build the fixed, offline results archive from the public 1.1.4 source tree."""
import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import zipfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
TAG = "assistant-v1.1.4-bvc.0.2.0-rc.2"
SOURCE = f"https://github.com/jabrailkhalil/xynapse/blob/{TAG}/"
BENCH = "research/bvc-evaluation/pairwise/planning-benefit/"
JUDGES = (("yandex", "DeepSeek V4.1 Flash"), ("qwen", "Qwen2.5-Coder 7B Q4_K_M"))
FROZEN = {
    "tasks.json": "270ec8560f5a7df60e8e6894efe51d5ac5d43417719d6f402872e1f2fc7058f0",
    "qwen.json": "cff4858b4d83198f2a14503ac273f2cf6379cc9ebb58fda0780946bf4bf44a96",
    "yandex.json": "03efa0ad85252ad6288abefd67c6e282b9de2b6e56e2d146a1ae878592d50c5f",
}


def source(path):
    return path.read_text(encoding="utf-8").encode("utf-8")


def results_csv(files):
    sheet = io.StringIO(newline="")
    writer = csv.writer(sheet, delimiter=";")
    writer.writerow(["Модель", "Задача", "Описание", "Вариантов", "Сравнений BVC",
                     "Полный опрос", "Запросов сэкономлено", "Токенов BVC", "Токенов полностью",
                     "Токенов сэкономлено", "Выбор BVC", "Выбор полного опроса", "Название решения"])
    tasks = json.loads(files["tasks.json"])
    for model, label in JUDGES:
        data = json.loads(files[model + ".json"])
        for task, result in zip(tasks, data["summary"]["detail"], strict=True):
            group = task["plan"]["options"]
            vote, all_votes = result["full"], result["exhaustive"]
            if result["id"] != task["id"] or vote["winner"] != all_votes["winner"]:
                raise ValueError("Inconsistent results")
            row = [label, task["id"], task["task"], len(group),
                   vote["calls"], all_votes["calls"], all_votes["calls"] - vote["calls"],
                   vote["tokens"], all_votes["tokens"], all_votes["tokens"] - vote["tokens"],
                   "ABCD"[vote["winner"]], "ABCD"[all_votes["winner"]], group[vote["winner"]]["name"]]
            if any(str(value).lstrip().startswith(("=", "+", "-", "@")) for value in row):
                raise ValueError("Unsafe CSV value")
            writer.writerow(row)
    return sheet.getvalue().encode("utf-8-sig")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path, help="New .zip file")
    dest = parser.parse_args().out
    if dest.suffix.lower() != ".zip" or dest.exists():
        raise SystemExit("Specify an unused ZIP path")
    files = {name: source(HERE / name) for name in (
        *FROZEN, "verify.py", "PROTOCOL.md", "ORDER.md", "order-check.json", "qwen-meta.json")}
    for name, sha in FROZEN.items():
        if hashlib.sha256(files[name]).hexdigest() != sha:
            raise ValueError(f"Unexpected digest for {name}")
    for model, _label in JUDGES:
        subprocess.run([sys.executable, "-B", str(HERE / "verify.py"), str(HERE / (model + ".json"))],
                       check=True)
    for name in ("NOTICE", "LICENSE"):
        files[name] = source(REPO / name)
    files["ORDER.md"] = files["ORDER.md"].replace(
        b"](LOCAL.md)", ("](" + SOURCE + BENCH + "LOCAL.md)").encode("ascii"))
    files["results.csv"] = results_csv(files)
    files["START-RU.txt"] = (
        "Xynapse Assistant 1.1.4 · Измерение расходов на выбор архитектуры\n\n"
        "Откройте results.csv в табличном редакторе. Разделитель — точка с запятой, кодировка UTF-8.\n"
        "В таблице 16 задач на модель. У каждой модели свой полный опрос по тем же вариантам.\n"
        "Сложите значения каждого столбца отдельно по моделям. Проценты считаются по суммам.\n"
        "Затраты относятся к голосованию. Для проверки получены и все пропущенные ответы.\n\n"
        "Для независимой проверки откройте терминал в распакованной папке и выполните\n"
        "python -B verify.py yandex.json\npython -B verify.py qwen.json\n"
        "Нужен Python 3.11 или новее. Модель, интернет и сторонние библиотеки не нужны.\n"
        "full — автостоп 1.1.4, exhaustive — полный опрос, standard — прежний лимит 1.1.3.\n"
        "При равном счёте приоритет у первого из лидеров в исходном списке вариантов.\n\n"
        "Задачи, нормализованные голоса и результаты находятся в tasks.json, yandex.json и qwen.json.\n"
        "ORDER.md описывает вторичную проверку перестановок на тех же записях. Указанные в нём\n"
        "команды запускаются из версии исходных текстов, указанной ниже.\n\n"
        "Методика, исходный код и ссылки на демо\n" + SOURCE + BENCH + "README.md\n"
    ).encode("utf-8")
    files["SHA256SUMS.txt"] = "".join(
        hashlib.sha256(content).hexdigest() + "  " + name + "\n"
        for name, content in sorted(files.items())).encode("ascii")
    with zipfile.ZipFile(dest, "x") as archive:
        for name, content in sorted(files.items()):
            entry = zipfile.ZipInfo(name, (2026, 12, 20, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, content, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(dest) as archive:
        if archive.namelist() != sorted(files) or any(
                archive.read(name) != content for name, content in files.items()):
            raise ValueError("Archive verification failed")
    print(dest.name, "entries", len(files), hashlib.sha256(dest.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
