"""Run the classroom language on system Python or XY_TEST_PYTHON."""
from pathlib import Path
import json
import os
import subprocess
import sys
import tempfile
import unittest


EXT = Path(__file__).resolve().parents[1] / 'extension'
PYTHON = os.environ.get('XY_TEST_PYTHON', sys.executable)


def program(statements):
    return 'алг\nнач\n' + statements + '\nкон\n'


class KumirTests(unittest.TestCase):
    def run_source(self, source, stdin='', encoding='utf-8', integrated=False):
        with tempfile.TemporaryDirectory(prefix='КуМир & 5 ') as folder:
            path = Path(folder, 'решение (тест) %TEMP% !.kum')
            path.write_bytes(source.encode(encoding))
            # The lesson must not supply modules to this interpreter.
            (path.parent / 'math.py').write_text('raise Exception("bad import")')
            args = [PYTHON, '-I', '-B', '-X', 'utf8', '-u']
            if integrated:
                args += [EXT / 'school_runner.py']
            else:
                args += [EXT / 'kumir_runner.py', path]
            result = subprocess.run(
                args, cwd=folder, env=dict(os.environ, XY_LIGHT_SOURCE=str(path)),
                input=stdin, capture_output=True, encoding='utf-8', timeout=10
            )
            self.assertNotIn('Traceback', result.stderr)
            self.assertEqual(path.read_bytes(), source.encode(encoding))
            return result

    def expect(self, code, text, data=''):
        result = self.run_source(program(code), data)
        self.assertEqual(result.stderr, '')
        self.assertEqual((result.returncode, result.stdout), (0, text))

    def test_unicode(self):
        src = 'алг мой первый алгоритм\nнач\nвывод "Привет, мир!; | ", 2 + 5, нс | пояснение\nкон'
        for enc in ('utf-8', 'utf-8-sig', 'utf-16'):
            with self.subTest(enc=enc):
                result = self.run_source(src, encoding=enc)
                self.assertEqual((result.stdout, result.stderr), ('Привет, мир!; | 7\n', ''))

    def test_console(self):
        self.expect('цел a, b\nвывод "Числа? "\nввод a, b\nвывод a+b, нс', 'Числа? 14\n', '6 8\n')
        self.expect('лит имя\nввод имя\nвывод "Привет, " + имя, нс', 'Привет, Иван Петров\n', 'Иван Петров\n')
        self.expect('лог ответ; сим с; вещ x; ввод ответ, с, x; вывод ответ," ",с," ",x:0:2',
                    'нет Ю 2.50', 'нет Ю 2,5\n')
        self.expect('цел х, у; ввод х, нс, у; вывод х + у', '8', '3 40\n5\n')

    def test_strings(self):
        self.expect('лит а="день"; а[1]:="т"; вывод а, " ", а[2:дс], " ", а[дс] # комментарий', 'тень ень ь')
        self.expect('лит а="# |"; а[1:3]:="а"; вывод а, а[дс], юникод("а"), символ(224)', 'аа1072а')
        self.expect('лит с="Кит"; ввод с[дс]; вывод с', 'Кий', 'й\n')

    def test_check_only(self):
        args = [PYTHON, '-I', '-S', '-B', '-X', 'utf8', EXT / 'kumir_runner.py', '--check']

        def check(source):
            result = subprocess.run(args, input=source, encoding='utf-8', timeout=5, capture_output=True)
            self.assertEqual((result.returncode, result.stderr), (0, ''))
            return result.stdout

        for src in [
            '', '| заголовок', '\ufeff' + program('вывод "Привет"'),
            program('вывод 1/0; ввод x; нц\nкц'), 'использовать Робот\n' + program('вправо'),
            program('начертить дом(1)') + 'алг начертить дом(цел x)\nнач\nкон',
            program('вывод неизвестная функция(42)'), program('целтаб а[1:5,1:2]'),
            program('вывод "не запускать меня"'),
        ]:
            with self.subTest(src=src):
                self.assertEqual(check(src), '')
        for src, expected, hint in [
            (program('цел x\nx = 1'), 4, ':='), (program('вывод "нет'), 3, 'кавычки'),
            (program('вывод (2*3'), 3, '«)»'), (program('если да\nвывод 1\nвсе'), 4, '«то»')
        ]:
            line, column, message, kind = json.loads(check(src))
            self.assertEqual((line, column, kind), (expected, 1, 'КуМир'))
            self.assertNotIn('Строка', message)
            self.assertIn(hint, message)

    def test_branches(self):
        self.expect('цел x=4; если 1 ≤ x <= 5 и не x=2 то вывод "да" иначе вывод "нет" всё', 'да')
        self.expect('если нет то вывод 1 иначе если да то вывод 2 все все', '2')
        self.expect('выбор\nпри 5=6: вывод 1\nпри да: вывод 2\nиначе вывод 3\nвсе', '2')
        self.expect('вывод да или 1 / 0 = 1, " ", 1 ≠ 1', 'да нет')

    def test_loops(self):
        self.expect('цел i, сумма цифр=0\nнц для i от 5 до 1 шаг -2\nсумма цифр := сумма цифр+i\nкц\nвывод сумма цифр', '9')
        self.expect('цел x; x := 12\nнц пока x>0\nвывод mod(x, 10)\nx := div(x, 10)\nкц', '21')
        self.expect('цел y=0\nнц\ny:=y+1\nкц при y > 3\nвывод y', '4')
        self.expect('нц 2 раза\nнц 4 раз\nвывод 3; выход\nкц\nкц', '33')
        self.expect('нц 9 раз\nстоп\nкц\nвывод 3', '')
        self.expect('цел i; нц для i от 7 до 2\nвывод i\nкц\nвывод 2', '2')

    def test_table(self):
        self.expect('цел таб t[-1:1]\nцел i\nнц для i от -1 до 1\nввод t[i]\nкц\nвывод t[-1]+t[1]', '7', '2\n44\n5\n')
        self.expect('целтаб а[1:3]; цел i, счёт 1=0\nнц для i от 1 до 3\nа[i]:=i**2\n'
                    'счёт 1:=счёт 1+а[i]\nкц\nвывод счёт 1', '14')
        self.expect('логтаб t[1:1]; t[1]:=да; если t[1] то вывод 42 все', '42')

    def test_math(self):
        self.expect('вывод 2+3*4, " ", 2**3**2, " ", -2**2, " ", sqrt(9), " ", дс("тест")', '14 512 -4 3 4')
        self.expect('вывод mod(-3, 2), " ", div(-3, 2), " ", int(-3.1)', '1 -2 -4')
        self.expect('вывод 1.5Е2:4:0," ",МАКСЦЕЛ', ' 150 2147483647')
        self.expect('вывод $FF, " ", irand(7,7), " ", 1 <= irnd(10) <= 10', '255 7 да')

    def test_procedures(self):
        result = self.run_source(program(
            'цел а=3, б=4, итог\nобмен(а, б)\nпосчитать(а, б, итог)\nвывод а, б, " ", итог'
        ) + 'алг обмен(аргрез цел х, у)\nнач\nцел буфер\nбуфер:=х\nх:=у\nу:=буфер\nкон\n'
            'алг посчитать(арг цел первое, второе, рез цел результат)\nнач\n'
            'результат := первое * второе\nкон')
        self.assertEqual((result.stdout, result.stderr), ('43 12', ''))

    def test_function_scope_and_recursion(self):
        result = self.run_source(program(
            'цел н=3\nвывод степень(н), " ", н, " ", можно'
        ) + 'алг цел степень(цел н)\nнач\n'
            'если н=0 то знач:=1; выход все\nзнач:=2*степень(н-1)\nкон\n'
            'алг лог можно\nнач\nзнач:=да\nкон')
        self.assertEqual((result.stdout, result.stderr), ('8 3 да', ''))

    def test_function_errors(self):
        for entry, helper, message in [
            ('повтори', 'алг повтори\nнач\nповтори\nкон', 'рекурсии'),
            ('вывод задача', 'алг цел задача\nнач\nкон', 'знач'),
            ('задача(2)', 'алг задача(цел а)\nнач\nа:=0\nкон', 'чтения'),
            ('задача(2)', 'алг задача(рез цел а)\nнач\nа:=0\nкон', 'переменная'),
            ('задача', 'алг задача(цел а)\nнач\nвывод а\nкон', 'аргументов'),
            ('задача', 'алг задача\nнач\nвывод 1/0\nкон', 'Строка 7.'),
            ('цел а=1; задача', 'алг задача\nнач\nвывод а\nкон', 'не объявлена'),
        ]:
            with self.subTest(entry=entry):
                result = self.run_source(program(entry) + helper)
                self.assertEqual(result.returncode, 1)
                self.assertIn(message, result.stderr)

    def test_actors_without_ui(self):
        result = self.run_source('использовать Робот\n' + program(
            'закрасить дорожку\nвывод клетка закрашена'
        ) + 'алг закрасить дорожку\nнач\nнц пока справа свободно\nвправо\nзакрасить\nкц\nкон')
        self.assertEqual((result.stdout, result.stderr), ('да', ''))

    def test_limits(self):
        cases = [
            ('вывод 12345**2147483647', 'велико'),
            ('вывод 2**(2**1000000000)', 'велико'),
            ('вывод "Hi" * 2147483647', 'число'),
            ('вывод 1Е999999999', 'велико'),
            ('целтаб t[1:2147483647]', 'ячеек'),
            ('лит х="текст"\nнц\nх:=х+х\nкц', 'слишком длинная'),
            ('нц\nвывод нс\nкц', 'много вывода'),
            ('цел x; нц\nx:=' + '+'.join(['1'] * 100) + '\nкц', 'предел шагов'),
            ('вывод ' + '(' * 150 + '1' + ')' * 150, 'вложенных'),
            ('|' + 'a' * (512 * 1024), '512 КБ'),
        ]
        for src, hint in cases:
            with self.subTest(hint=hint):
                result = self.run_source(program(src))
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(hint, result.stderr)

    def test_errors(self):
        cases = [
            ('вывод "Не закрыто', 'кавычки'), ('цел x; вывод x', 'задайте'),
            ('вывод 1/0', 'ноль'), ('цел x; x = 4', ':='),
            ('ввод а', 'не объявлена'), ('цел а; ввод а', 'Не хватает'),
            ('вывод 2**1000000000', 'велико'), ('цел таб а[1:2]; вывод а[3]', 'вне границ'),
            ('вывод sqrt(-1)', 'аргументы'), ('утв нет', 'условие'),
            ('вывод "т" * 2', 'число'), ('цел i; нц для i от 1 до 3 шаг 0\nкц', 'Шаг'),
            ('вывод "a":9999999', 'Ширина'), ('вывод 5\nиспользовать Робот', 'КуМир 2'),
            ('вывод "bad"\nвывод foo(3)', 'КуМир 2'),
            ('вывод неизвестная переменная', 'Строка 3.'), ('нц\nкц', 'предел шагов'),
        ]
        for source, hint in cases:
            with self.subTest(source=source):
                result = self.run_source(program(source))
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(hint, result.stderr)
                self.assertEqual(result.stdout, '')

    def test_unsupported(self):
        for source in [
            'использовать Водолей\n' + program('перелить'), program('вывод 7') + program('вывод 8'),
            program('вывод 123\nФввод "данные.txt"'), program('целтаб m[1:5,1:5]'),
            program('вывод 123\nрисовать(10)'), 'алг сумма(цел х)\nнач\nвывод х\nкон'
        ]:
            result = self.run_source(source)
            self.assertIn('Открыть в КуМир 2', result.stderr)
            self.assertEqual(result.stdout, '')

    def test_launcher(self):
        result = self.run_source(program('цел а; ввод а; вывод "Ответ ", а+2, нс'), '5\n', integrated=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Ответ 7\n', result.stdout)
        self.assertIn('Программа выполнена', result.stdout)


if __name__ == '__main__':
    unittest.main()
