"""Run a saved school SQL script on a fresh in-memory SQLite database."""

import sqlite3
import sys
from contextlib import closing
from pathlib import Path


def statements(source):
    """SQLite recognizes semicolons inside comments, quotes and triggers."""
    start = 0
    line = 1
    for end, char in enumerate(source, 1):
        if char != ";":
            continue
        chunk = source[start:end]
        if sqlite3.complete_statement(chunk):
            yield line + chunk[:len(chunk) - len(chunk.lstrip())].count("\n"), chunk
            start = end
            line += chunk.count("\n")
    tail = source[start:]
    if tail.strip():
        yield line + tail[:len(tail) - len(tail.lstrip())].count("\n"), tail


def authorize(action, arg1, arg2, database, trigger):
    # Lessons never need to open a second database or export one to disk.
    if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH):
        return sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK


def cell(value):
    if value is None:
        return "NULL"
    if isinstance(value, bytes):
        return value.hex()
    return "".join(char if char.isprintable() else " " for char in str(value))


def table(cursor):
    headings = [cell(column[0]) for column in cursor.description]
    print(" | ".join(headings))
    print("-+-".join("-" * len(name) for name in headings))
    count = 0
    for row in cursor:
        print(" | ".join(map(cell, row)))
        count += 1
    print(f"Строк в результате — {count}.\n")


def explain(error):
    raw = str(error)
    for reason, message in (
        ("no such table: ", "Нет таблицы "),
        ("no such column: ", "Нет столбца "),
        ("no such function: ", "Нет функции "),
    ):
        if raw.startswith(reason):
            return message + raw[len(reason):]
    if raw == "not authorized":
        return "В учебной базе отключена работа с другими файлами баз данных."
    if raw == "incomplete input":
        return "Запрос не закончен."
    if raw.endswith(": syntax error"):
        return "Проверьте синтаксис. " + raw
    return raw


def main(script):
    try:
        source = Path(script).read_text(encoding="utf-8-sig")
    except (OSError, UnicodeError):
        print("Не удалось прочитать SQL. Проверьте файл и сохраните его в UTF-8.", file=sys.stderr)
        return 1
    print("SQLite · база создаётся заново при каждом запуске.\n")
    line = 1
    try:
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("PRAGMA temp_store = MEMORY")
            db.set_authorizer(authorize)
            for line, statement in statements(source):
                cursor = db.execute(statement)
                if cursor.description:
                    table(cursor)
                elif cursor.rowcount >= 0:
                    print(f"Изменено строк — {cursor.rowcount}.")
    except sqlite3.Error as error:
        print(f"Ошибка SQL в запросе со строки {line}. {explain(error)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
