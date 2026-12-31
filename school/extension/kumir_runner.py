"""Small offline subset of the Russian school algorithmic language.

A .kum file is data: parse it completely before running any statement. The
interpreter has only console I/O, a closed function list and classroom actors.
The graphical host supplies the starting field and consumes the final trace.
"""
import importlib.util
import math
import operator
import random
import re
import sys
from pathlib import Path


# With -I the lesson folder and PYTHONPATH must stay outside the import path.
_spec = importlib.util.spec_from_file_location('kumir_actors', Path(__file__).with_name('kumir_actors.py'))
actors = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(actors)

MAX_FILE = 512 * 1024
MAX_STRING = 65536
MAX_OUTPUT = 1024 * 1024
MAX_STEPS = 1_000_000
MAX_CELLS = 50_000
MAX_INTEGER = 2 ** 31 - 1
FULL = 'Откройте программу через «Открыть в КуМир 2…».'
TYPES = {'цел', 'вещ', 'сим', 'лит', 'лог', 'цвет'}
TABLES = {kind + 'таб': kind for kind in TYPES}
COMPARE = {'=': operator.eq, '<>': operator.ne, '>': operator.gt, '<': operator.lt,
           '>=': operator.ge, '<=': operator.le}
PRIORITY = {
    'или': 1, 'и': 2, **dict.fromkeys(COMPARE, 3),
    '+': 4, '-': 4, '*': 5, '/': 5, '**': 7
}
KEYWORDS = TYPES | set(TABLES) | set("""
    алг нач кон дано надо утв ввод вывод не и или да нет нс если то иначе все выбор
    при нц для от до шаг пока кц кц_при раз раза выход стоп таб исп использовать
    арг рез аргрез знач пауза файл кон_исп
""".split())
UNSUPPORTED = {'исп', 'использовать', 'файл', 'Фввод', 'Фвывод', 'пауза', 'НАЗНАЧИТЬ', 'ВКЛЮЧИТЬ'}
ALIAS = {'≠': '<>', '≤': '<=', '≥': '>=', 'всё': 'все', '−': '-'}
TOKEN = re.compile(
    r'''\s+|[|#].*|"[^"]*"|'[^']*'|[0-9]+(?:\.[0-9]*)?(?:[EeЕе][+-]?[0-9]+)?'''
    r'|\$[0-9A-Fa-f]+|[^\W\d]\w*|:=|<>|<=|>=|\*\*|.'
)


class Problem(Exception):
    def __init__(self, line, message):
        self.line = line
        self.message = message
        super().__init__(f'Строка {line}. {message}' if line else message)


class Unsupported(Problem):
    """A limit of this subset is not a syntax error in the full language."""


def tokens(source):
    result = []
    for line, text in enumerate(source.splitlines(), 1):
        for match in TOKEN.finditer(text):
            part = match.group()
            if part.isspace():
                continue
            if part.startswith(('|', '#')):
                break
            if part in ('"', "'"):
                raise Problem(line, 'Закройте кавычки в конце строки.')
            if len(result) >= 60000:
                raise Unsupported(line, 'Слишком большая программа для учебного режима. ' + FULL)
            result.append((line, ALIAS.get(part, part)))
        if result and result[-1][1] != ';':
            result.append((line, ';'))
    result.append((result[-1][0] if result else 1, ''))
    return result


def number(token):
    if token.startswith('$'):
        return int(token[1:], 16)
    token = token.replace('Е', 'E').replace('е', 'e')
    return float(token) if '.' in token or 'e' in token.lower() else int(token)


class Parser:
    def __init__(self, source, actor=None):
        self.words = tokens(source)
        self.pos = 0
        self.declared = set()
        self.actor = actor
        self.routines = {}
        self.return_kind = None

    @property
    def line(self):
        return self.words[self.pos][0]

    @property
    def token(self):
        return self.words[self.pos][1]

    def take(self):
        token = self.token
        if not token:
            raise Problem(self.line, 'Неожиданный конец программы.')
        self.pos += 1
        return token

    def accept(self, word):
        if self.token == word:
            self.take()
            return True
        return False

    def expect(self, word):
        if not self.accept(word):
            raise Problem(self.line, f'Ожидается «{word}».')

    def lines(self):
        while self.accept(';'):
            pass

    def name(self):
        if self.actor == 'robot' and self.token in (*actors.SIDES, 'клетка'):
            # The language permits inserting "не" inside a logical name.
            if self.words[self.pos + 1][1] == 'не':
                first = self.take()
                self.take()
                return first + ' не ' + self.take()
        words = []
        while self.token not in KEYWORDS and (self.token.isidentifier() or words and self.token.isdecimal()):
            words.append(self.take())
        if not words:
            raise Problem(self.line, 'Укажите имя переменной.')
        return ' '.join(words)

    def items(self, parse):
        values = [parse()]
        while self.accept(','):
            values.append(parse())
        return values

    def index(self):
        if not self.accept('['):
            return None
        start = self.expression()
        end = self.expression() if self.accept(':') else None
        if self.token == ',':
            raise Unsupported(self.line, 'Для многомерных таблиц нужен полный КуМир. ' + FULL)
        self.expect(']')
        return start, end

    def target(self):
        if self.return_kind and self.accept('знач'):
            return 'знач', None
        return self.name(), self.index()

    def arguments(self):
        if not self.accept('('):
            return []
        args = self.items(self.expression) if self.token != ')' else []
        self.expect(')')
        return args

    def expression(self, level=1, depth=0):
        if depth > 80:
            raise Problem(self.line, 'Слишком много вложенных выражений.')
        current = self.token
        if current == '@':
            raise Unsupported(self.line, 'Для проверки заданий учителя нужен полный КуМир. ' + FULL)
        if current in ('+', '-', 'не'):
            self.take()
            left = ('unary', current, self.expression(3 if current == 'не' else 6, depth + 1))
        elif self.accept('('):
            left = self.expression(1, depth + 1)
            self.expect(')')
        elif current.startswith(('"', "'")):
            left = ('literal', self.take()[1:-1])
        elif current in ('да', 'нет'):
            left = ('literal', self.take() == 'да')
        elif self.return_kind and self.accept('знач'):
            left = ('variable', ('знач', None))
        elif current and (current[0].isdigit() or current.startswith('$')):
            try:
                left = ('literal', number(self.take()))
            except ValueError:
                raise Problem(self.line, 'Проверьте запись числа.') from None
        elif current.isidentifier() and current not in KEYWORDS:
            name = self.name()
            normal = actors.normalize(name)
            sensor = normal.replace(' не ', ' ')
            if self.actor == 'robot' and sensor in actors.SENSORS:
                if self.accept('('):
                    self.expect(')')
                left = ('sensor', sensor, normal != sensor)
            elif self.actor in ('turtle', 'draftsman') and normal in actors.COLORS:
                left = ('literal', normal)
            elif name in self.routines:
                if not self.routines[name]:
                    raise Problem(self.line, f'Алгоритм «{name}» не возвращает значение.')
                left = ('routine', name, self.arguments())
            elif self.accept('('):
                if name not in FUNCTIONS:
                    raise Unsupported(self.line, f'Функция «{name}» недоступна в учебном режиме. {FULL}')
                args = self.items(self.expression) if self.token != ')' else []
                self.expect(')')
                left = ('call', name, args)
            elif name == 'МАКСЦЕЛ':
                left = ('literal', MAX_INTEGER)
            elif name == 'МАКСВЕЩ':
                left = ('literal', sys.float_info.max)
            elif name == 'дс':
                left = ('length', None)
            else:
                left = ('variable', (name, self.index()))
        else:
            raise Problem(self.line, 'Ожидается число, переменная или выражение.')

        while PRIORITY.get(self.token, 0) >= level:
            op = self.take()
            rhs = self.expression(PRIORITY[op] + (op != '**'), depth + 1)
            if op in COMPARE:
                pairs = [(op, rhs)]
                while self.token in COMPARE:
                    pairs.append((self.take(), self.expression(4, depth + 1)))
                left = ('compare', left, pairs)
            else:
                left = (op, left, rhs)
        return left

    def io_item(self, output):
        if self.accept('нс'):
            return None
        if not output:
            return self.target()
        item = self.expression()
        width = self.expression() if self.accept(':') else None
        precision = self.expression() if width and self.accept(':') else None
        return item, width, precision

    def declaration(self, table):
        if self.token in TYPES or self.token in TABLES:
            raise Unsupported(self.line, 'В учебном режиме объявляйте разные типы на отдельных строках. ' + FULL)
        name = self.name()
        if name in self.declared:
            raise Problem(self.line, f'Имя «{name}» уже объявлено.')
        self.declared.add(name)
        bounds = None
        if table:
            self.expect('[')
            start = self.expression()
            self.expect(':')
            bounds = start, self.expression()
            if self.token == ',':
                raise Unsupported(self.line, 'Для многомерных таблиц нужен полный КуМир. ' + FULL)
            self.expect(']')
        init = None
        if self.accept('='):
            if table:
                raise Unsupported(self.line, 'Заполните таблицу в цикле или используйте полный КуМир. ' + FULL)
            init = self.expression()
        return name, bounds, init

    def branch(self, op):
        cases = []
        if op == 'если':
            condition = self.expression()
            self.lines()
            self.expect('то')
            cases.append((condition, self.block()))
        else:
            self.lines()
            if self.token != 'при':
                raise Problem(self.line, 'После «выбор» ожидается «при».')
            while self.accept('при'):
                condition = self.expression()
                self.expect(':')
                cases.append((condition, self.block()))
        otherwise = self.block() if self.accept('иначе') else []
        self.expect('все')
        return 'branch', cases, otherwise

    def loop(self):
        spec = ('always',)
        if self.accept('для'):
            counter = self.name()
            self.expect('от')
            start = self.expression()
            self.expect('до')
            end = self.expression()
            step = self.expression() if self.accept('шаг') else ('literal', 1)
            spec = 'range', counter, start, end, step
        elif self.accept('пока'):
            spec = 'while', self.expression()
        elif self.token != ';':
            spec = 'times', self.expression()
            if not self.accept('раза'):
                self.expect('раз')
        body = self.block()
        last = self.line
        if self.accept('кц_при'):
            until = self.expression()
        else:
            self.expect('кц')
            until = self.expression() if self.accept('при') else None
        return 'loop', spec, body, until, last

    def actor_command(self):
        # Algorithmic language names may contain several words.
        names = actors.COMMANDS[self.actor]
        for length in (3, 2, 1):
            command = actors.normalize(' '.join(t for _, t in self.words[self.pos:self.pos + length]))
            if command not in names:
                continue
            self.pos += length
            signature = names[command]
            args = []
            if self.accept('('):
                if self.token != ')':
                    args = self.items(self.expression)
                self.expect(')')
            elif signature:
                args = self.items(self.expression)
            if len(args) != len(signature):
                raise Problem(self.line, f'Команда «{command}» ожидает аргументов: {len(signature)}.')
            return 'actor', command, args

    def statement(self):
        op = self.token
        if op in TYPES or op in TABLES:
            kind = TABLES.get(self.take(), op)
            table = op in TABLES or self.accept('таб')
            return 'declare', kind, self.items(lambda: self.declaration(table))
        if op in ('если', 'выбор'):
            return self.branch(self.take())
        if self.accept('нц'):
            return self.loop()
        if op in ('ввод', 'вывод'):
            self.take()
            return op, self.items(lambda: self.io_item(op == 'вывод'))
        if op in ('выход', 'стоп'):
            return (self.take(),)
        if self.accept('утв'):
            return 'утв', self.expression()
        if op in UNSUPPORTED or op == 'алг':
            raise Unsupported(self.line, f'«{op}» требует полной версии. {FULL}')
        if op == '@':
            raise Unsupported(self.line, 'Проверка заданий учителя доступна в полном КуМире. ' + FULL)
        # A helper such as "закрасить столбик" must win over "закрасить".
        if self.routines and op.isidentifier() and op not in KEYWORDS:
            start = self.pos
            name = self.name()
            if name in self.routines:
                if self.routines[name]:
                    raise Problem(self.line, f'Используйте значение функции «{name}» в выражении.')
                return 'routine', name, self.arguments()
            self.pos = start
        if self.actor:
            action = self.actor_command()
            if action:
                return action
        target = self.target()
        if self.token == '=':
            raise Problem(self.line, 'Для присваивания используйте «:=».')
        if self.token != ':=':
            if not self.actor and any(actors.normalize(target[0]) in actions for actions in actors.COMMANDS.values()):
                raise Unsupported(self.line, 'Выберите исполнителя или добавьте «использовать» перед «алг».')
            raise Unsupported(self.line, f'Проверьте имя алгоритма «{target[0]}» или знак присваивания «:=». ' + FULL)
        self.take()
        return 'set', target, self.expression()

    def block(self):
        ends = ('иначе', 'все', 'при', 'кц', 'кц_при', 'кон', '')
        body = []
        self.lines()
        while self.token not in ends:
            body.append((self.line, self.statement()))
            if self.token not in ends and self.token != ';':
                raise Problem(self.line, 'Разделите команды новой строкой или точкой с запятой.')
            self.lines()
        return body

    def collect_headers(self):
        # Resolve forward and recursive calls before parsing any statements.
        saved = self.pos
        for index in range(saved + 1, len(self.words) - 1):
            if self.words[index][1] != 'алг':
                continue
            self.pos = index + 1
            kind = self.take() if self.token in TYPES else None
            if self.token == '@':
                raise Unsupported(self.line, 'Для проверки заданий учителя нужен полный КуМир. ' + FULL)
            if not self.token.isidentifier() or self.token in KEYWORDS:
                raise Unsupported(self.line, 'Для дополнительного алгоритма нужно имя. ' + FULL)
            name = self.name()
            if name in self.routines:
                raise Problem(self.line, f'Алгоритм «{name}» уже объявлен.')
            self.routines[name] = kind
        self.pos = saved

    def parameters(self):
        if not self.accept('(') or self.accept(')'):
            return []
        params = []
        kind, mode = None, 'арг'
        while True:
            if len(params) >= 64:
                raise Unsupported(self.line, 'В учебном режиме доступно до 64 параметров. ' + FULL)
            if self.token in ('арг', 'рез', 'аргрез'):
                mode = self.take()
                if mode == 'арг' and self.accept('рез'):
                    mode = 'аргрез'
                kind = None
            elif self.token in TYPES:
                mode = 'арг'
            if self.token in TYPES:
                kind = self.take()
            if self.token in TABLES or self.token == 'таб':
                raise Unsupported(self.line, 'Передача таблиц доступна в полном КуМире. ' + FULL)
            if not kind:
                raise Problem(self.line, 'Укажите тип параметра алгоритма.')
            name = self.name()
            if name in self.declared:
                raise Problem(self.line, f'Параметр «{name}» уже объявлен.')
            self.declared.add(name)
            params.append((mode, kind, name))
            if not self.accept(','):
                break
        self.expect(')')
        return params

    def algorithm_body(self):
        self.lines()
        start, end = [], []
        while self.token in ('дано', 'надо'):
            line = self.line
            dest = start if self.take() == 'дано' else end
            if self.token != ';':
                dest.append((line, ('утв', self.expression())))
            self.lines()
        self.expect('нач')
        body = self.block()
        self.expect('кон')
        self.lines()
        return start + body + end

    def program(self):
        self.lines()
        while self.accept('использовать'):
            name = self.name()
            actor = actors.ACTORS.get(actors.normalize(name))
            if not actor:
                raise Unsupported(self.line, f'Для исполнителя «{name}» нужен полный КуМир. ' + FULL)
            if self.actor and self.actor != actor:
                raise Unsupported(self.line, 'Выберите одного исполнителя, указанного в программе. ' + FULL)
            self.actor = actor
            self.lines()
        if self.token in UNSUPPORTED:
            raise Unsupported(self.line, 'Для исполнителей нужен полный КуМир. ' + FULL)
        if self.token in TYPES or self.token in TABLES:
            raise Unsupported(self.line, 'Перенесите объявления переменных в «нач … кон». ' + FULL)
        self.collect_headers()
        self.expect('алг')
        if self.token.isidentifier() and self.token not in KEYWORDS:
            self.name()
        if self.token not in (';', 'нач'):
            raise Unsupported(self.line, 'Главный алгоритм должен быть без параметров. ' + FULL)
        body = self.algorithm_body()
        definitions = {}
        while self.accept('алг'):
            self.declared = set()
            self.return_kind = self.take() if self.token in TYPES else None
            name = self.name()
            params = self.parameters()
            definitions[name] = self.return_kind, params, self.algorithm_body()
        if self.token:
            raise Unsupported(self.line, 'После «кон» ожидается следующий алгоритм. ' + FULL)
        return [(1, ('activate', self.actor, definitions))] + body


# Only functions in this list are callable. An argument signature records
# both the arity and whether each value must be numeric, integer or literal.
FUNCTIONS = {
    'sqrt': ('n', math.sqrt), 'abs': ('n', math.fabs), 'iabs': ('i', abs),
    'min': ('nn', lambda x, y: float(min(x, y))), 'max': ('nn', lambda x, y: float(max(x, y))),
    'imin': ('ii', min), 'imax': ('ii', max),
    'div': ('ii', operator.floordiv), 'mod': ('ii', operator.mod),
    'int': ('n', math.floor), 'sign': ('n', lambda x: (x > 0) - (x < 0)),
    'sin': ('n', math.sin), 'cos': ('n', math.cos), 'tg': ('n', math.tan),
    'ctg': ('n', lambda x: 1.0 / math.tan(x)), 'arcctg': ('n', lambda x: math.atan2(1, x)),
    'arcsin': ('n', math.asin), 'arccos': ('n', math.acos), 'arctg': ('n', math.atan),
    'exp': ('n', math.exp), 'ln': ('n', math.log), 'lg': ('n', math.log10),
    'irnd': ('i', lambda n: random.randint(1, n)), 'irand': ('ii', random.randint),
    'rnd': ('n', lambda x: random.uniform(0, x)), 'rand': ('nn', random.uniform),
    'длин': ('s', len), 'дс': ('s', len), 'юникод': ('c', ord),
    'код': ('c', lambda c: c.encode('cp1251')[0]),
    'символ': ('i', lambda n: bytes((n,)).decode('cp1251')),
}
TYPED = {'цел': 'i', 'вещ': 'n', 'лит': 's', 'лог': 'b', 'сим': 'c', 'цвет': 'p'}
LABELS = {'i': 'целое число', 'n': 'число', 's': 'строка', 'b': 'логическое значение', 'c': 'символ',
          'p': 'название цвета, например красный'}


def typed(x, kind):
    valid = (
        kind == 'n' and type(x) in (int, float) or
        kind == 'i' and type(x) is int or
        kind == 's' and type(x) is str or
        kind == 'b' and type(x) is bool or
        kind == 'c' and type(x) is str and len(x) == 1 or
        kind == 'p' and type(x) is str and actors.normalize(x) in actors.COLORS
    )
    if not valid:
        raise ValueError('Ожидается ' + LABELS[kind] + '.')
    return x


def bounded(x):
    if type(x) is int and not -MAX_INTEGER - 1 <= x <= MAX_INTEGER:
        raise ValueError('Целое число выходит за границы типа «цел».')
    if type(x) is float and not math.isfinite(x):
        raise ValueError('Вещественное число слишком велико.')
    if type(x) is str and len(x) > MAX_STRING:
        raise ValueError('Строка слишком длинная для учебного режима.')
    return x


def arithmetic(op, x, y):
    if op == '+' and type(x) is str and type(y) is str:
        return bounded(x + y)
    typed(x, 'n')
    typed(y, 'n')
    if op == '**':
        if type(x) is int and type(y) is int and y >= 0:
            if y > 31 and abs(x) > 1:
                raise OverflowError
            return bounded(x ** y)
        return bounded(math.pow(x, y))
    if op == '+':
        return bounded(x + y)
    if op == '-':
        return bounded(x - y)
    if op == '*':
        return bounded(x * y)
    return bounded(x / y)


class ExitLoop(Exception):
    """Exit the innermost loop, or return from the program outside a loop."""


class Stop(Exception):
    """Terminate even in nested loops."""


class Interpreter:
    def __init__(self, actor=None):
        self.actor = actor
        self.routines = {}
        self.read_only = set()
        self.depth = 0
        self.cells = 0
        self.types = {}
        self.values = {}
        self.arrays = {}
        self.line = 0
        self.steps = MAX_STEPS
        self.output_left = MAX_OUTPUT
        self.lines_left = 10_000
        self.chars = 0
        self.string_length = None

    def tick(self, line):
        self.line = line
        self.steps -= 1
        if self.steps < 0:
            raise Problem(line, 'Достигнут предел шагов учебного режима. Проверьте условие цикла.')

    def location(self, target):
        name, index = target
        if name not in self.types:
            raise Problem(self.line, f'Переменная «{name}» не объявлена.')
        if name in self.arrays:
            if index is None:
                raise Problem(self.line, f'Укажите индекс таблицы «{name}».')
            if index[1] is not None:
                raise Problem(self.line, 'Вырезку можно сделать только из строки.')
            value = typed(self.value(index[0]), 'i')
            low, high = self.arrays[name]
            if not low <= value <= high:
                raise Problem(self.line, f'Индекс {value} вне границ таблицы «{name}» от {low} до {high}.')
            return name, value
        if index is None:
            return name, None
        if self.types[name] != 'лит':
            raise Problem(self.line, f'«{name}» не таблица и не строка.')
        text = self.values.get((name, None))
        if text is None:
            raise Problem(self.line, f'Сначала задайте значение «{name}».')
        # "дс" inside square brackets denotes the length of this very string.
        outer = self.string_length
        self.string_length = len(text)
        try:
            start = typed(self.value(index[0]), 'i')
            end = typed(self.value(index[1]), 'i') if index[1] else start
        finally:
            self.string_length = outer
        if not 1 <= start <= end <= len(text):
            raise Problem(self.line, f'Индекс за границами строки «{name}».')
        return name, (start - 1, end, index[1] is None)

    def assign(self, loc, x):
        kind = self.types[loc[0]]
        if loc[0] in self.read_only:
            raise Problem(self.line, f'Входной параметр «{loc[0]}» доступен только для чтения.')
        if isinstance(loc[1], tuple):
            start, stop, single = loc[1]
            loc = loc[0], None
            text = self.values[loc]
            typed(x, 'c' if single else 's')
            self.steps -= len(text) // 512
            x = text[:start] + x + text[stop:]
        typed(bounded(x), TYPED[kind])
        if loc not in self.values:
            self.cells += 1
            if self.cells > MAX_CELLS:
                raise Unsupported(self.line, 'Слишком много значений для учебного режима. ' + FULL)
        if type(x) is str:
            self.chars += len(x) - len(self.values.get(loc, ''))
            if self.chars > 2 * MAX_OUTPUT:
                raise Problem(self.line, 'Слишком много текста для учебного режима.')
        self.values[loc] = float(x) if kind == 'вещ' else x

    def call(self, name, arguments):
        kind, params, body = self.routines[name]
        line = self.line
        if self.depth >= 40:
            raise Problem(line, 'Слишком много вложенных вызовов. Проверьте условие выхода из рекурсии.')
        if len(params) != len(arguments):
            raise Problem(line, f'Алгоритм «{name}» ожидает аргументов: {len(params)}.')
        incoming, outgoing = {}, {}
        for (mode, expected, param), arg in zip(params, arguments):
            self.tick(line)
            if mode != 'арг':
                if arg[0] != 'variable':
                    raise Problem(line, f'Для результата «{param}» нужна переменная.')
                loc = self.location(arg[1])
                if self.types[loc[0]] != expected or loc[0] in self.read_only:
                    raise Problem(line, f'Для результата «{param}» нужна изменяемая переменная типа «{expected}».')
                outgoing[param] = loc
            if mode != 'рез':
                incoming[param] = typed(self.value(arg), TYPED[expected])

        # Only variables get a new scope. Actors and work limits span all calls.
        outer = self.types, self.values, self.arrays, self.read_only, self.chars, self.cells
        self.depth += 1
        self.types = {p: typename for _, typename, p in params}
        if kind:
            self.types['знач'] = kind
        self.values, self.arrays, self.read_only = {}, {}, set()
        try:
            for param, value in incoming.items():
                self.assign((param, None), value)
            self.read_only = {p for mode, _, p in params if mode == 'арг'}
            try:
                self.block(body)
            except ExitLoop:
                pass
            results = {}
            for param in outgoing:
                if (param, None) not in self.values:
                    raise Problem(line, f'Алгоритм «{name}» не задал результат «{param}».')
                results[param] = self.values[param, None]
            result = self.values.get(('знач', None))
            if kind and result is None:
                raise Problem(line, f'В функции «{name}» не задано «знач».')
        finally:
            self.depth -= 1
            self.types, self.values, self.arrays, self.read_only, self.chars, self.cells = outer
        self.line = line
        for param, loc in outgoing.items():
            self.assign(loc, results[param])
        return result

    def value(self, expr):
        # A large expression inside a single loop statement must also be bounded.
        self.tick(self.line)
        op, first = expr[:2]
        if op == 'literal':
            return bounded(first)
        if op == 'sensor':
            return not self.actor.sense(first) if expr[2] else self.actor.sense(first)
        if op == 'routine':
            return self.call(first, expr[2])
        if op == 'length':
            if self.string_length is None:
                raise Problem(self.line, 'Используйте «дс» внутри индекса строки или «длин(строка)».')
            return self.string_length
        if op == 'variable':
            loc = self.location(first)
            if isinstance(loc[1], tuple):
                start, stop, _ = loc[1]
                return self.values[(loc[0], None)][start:stop]
            if loc not in self.values:
                raise Problem(self.line, f'Сначала задайте значение «{loc[0]}».')
            return self.values[loc]
        last = expr[2]
        if op == 'call':
            sig, function = FUNCTIONS[first]
            if len(sig) != len(last):
                raise Problem(self.line, f'Функция «{first}» ожидает аргументов: {len(sig)}.')
            args = [typed(self.value(x), k) for x, k in zip(last, sig)]
            if first in ('div', 'mod') and args[1] < 0:
                raise ValueError('Делитель должен быть положительным.')
            return bounded(function(*args))
        if op == 'unary':
            if first == 'не':
                return not self.condition(last)
            if first == '-' and last == ('literal', 2 ** 31):
                return -2 ** 31
            x = typed(self.value(last), 'n')
            return bounded(-x if first == '-' else x)
        if op == 'и':
            return self.condition(first) and self.condition(last)
        if op == 'или':
            return self.condition(first) or self.condition(last)
        x = self.value(first)
        if op == 'compare':
            for relation, rhs in last:
                y = self.value(rhs)
                if type(x) != type(y) and not (type(x) in (int, float) and type(y) in (int, float)):
                    raise ValueError('Для сравнения нужны величины одного типа.')
                if not COMPARE[relation](x, y):
                    return False
                x = y
            return True
        y = self.value(last)
        if op == '+' and type(x) is str and type(y) is str:
            self.steps -= (len(x) + len(y)) // 512
        return arithmetic(op, x, y)

    def condition(self, expr):
        return typed(self.value(expr), 'b')

    def read(self, targets):
        missing = None
        rest = missing
        for i, target in enumerate(targets):
            if target is None:
                rest = missing
                continue
            loc = self.location(target)
            kind = self.types[loc[0]]
            if isinstance(loc[1], tuple) and loc[1][2]:
                kind = 'сим'
            if rest is missing:
                line = sys.stdin.readline(MAX_STRING + 2)
                if not line:
                    raise Problem(self.line, 'Не хватает данных для команды «ввод».')
                rest = line.rstrip('\r\n')
                if len(rest) > MAX_STRING:
                    raise ValueError('Строка ввода слишком длинная.')
            if kind == 'лит' and (i + 1 == len(targets) or targets[i + 1] is None):
                item, rest = rest, missing
            else:
                parts = rest.split(None, 1)
                if not parts:
                    raise Problem(self.line, f'Введите значение для «{loc[0]}».')
                item = parts[0]
                rest = parts[1] if len(parts) > 1 else missing
            try:
                if kind == 'лог':
                    item = {'да': True, 'нет': False}[item.lower()]
                elif kind == 'цел':
                    if not re.fullmatch(r'[+-]?[0-9]+', item):
                        raise ValueError
                    item = int(item)
                elif kind == 'вещ':
                    item = float(item.replace(',', '.').replace('е', 'e').replace('Е', 'E'))
                elif len(item) >= 2 and item[0] in ('"', "'") and item[-1] == item[0]:
                    item = item[1:-1]
            except (KeyError, ValueError):
                raise Problem(self.line, f'Для «{loc[0]}» требуется {LABELS[TYPED[kind]]}.') from None
            self.assign(loc, item)

    def display(self, item):
        if item is None:
            return '\n'
        expr, width, precision = item
        x = self.value(expr)
        size = typed(self.value(width), 'i') if width else 0
        if not 0 <= size <= 512:
            raise ValueError('Ширина поля должна быть от 0 до 512.')
        if precision:
            digits = typed(self.value(precision), 'i')
            if not 0 <= digits <= 30:
                raise ValueError('Укажите от 0 до 30 знаков после точки.')
            text = format(typed(x, 'n'), f'.{digits}f')
        elif type(x) is bool:
            text = 'да' if x else 'нет'
        elif type(x) is float:
            text = format(x, '.15g')
        else:
            text = str(x)
        return text.rjust(size)

    def repeat(self, spec, body, until, last):
        line = self.line
        kind = spec[0]
        if kind == 'range':
            name = spec[1]
            counter = self.location((name, None))
            if self.types[name] != 'цел':
                raise Problem(line, 'Счётчик цикла должен иметь тип «цел».')
            current, end, step = [typed(self.value(x), 'i') for x in spec[2:]]
            if not step:
                raise Problem(line, 'Шаг цикла не может быть равен нулю.')
        elif kind == 'times':
            times = typed(self.value(spec[1]), 'i')
        while True:
            self.tick(line)
            if kind == 'range':
                if (step > 0 and current > end) or (step < 0 and current < end):
                    break
                self.assign(counter, current)
                current += step
            elif kind == 'times':
                if times <= 0:
                    break
                times -= 1
            elif kind == 'while' and not self.condition(spec[1]):
                break
            try:
                self.block(body)
            except ExitLoop:
                break
            self.line = last
            if until is not None and self.condition(until):
                break

    def block(self, instructions):
        for line, command in instructions:
            self.tick(line)
            op = command[0]
            if op == 'выход':
                raise ExitLoop
            if op == 'стоп':
                raise Stop
            first = command[1]
            if op == 'activate':
                self.routines = command[2]
                if first and self.actor is None:
                    self.actor = actors.Actor(first)
            elif op == 'routine':
                self.call(first, command[2])
            elif op == 'actor':
                signature = actors.COMMANDS[self.actor.kind][first]
                args = [typed(self.value(arg), kind) for arg, kind in zip(command[2], signature)]
                self.actor.perform(first, args, line)
            elif op == 'declare':
                for name, bounds, init in command[2]:
                    self.tick(line)
                    self.types[name] = first
                    if bounds:
                        low, high = [typed(self.value(x), 'i') for x in bounds]
                        if high < low:
                            raise Problem(line, 'Проверьте границы таблицы.')
                        if high - low + 1 > MAX_CELLS:
                            raise Unsupported(line, 'В учебном режиме доступно до 50 000 ячеек. ' + FULL)
                        self.arrays[name] = low, high
                    if init:
                        self.assign((name, None), self.value(init))
            elif op == 'set':
                self.assign(self.location(first), self.value(command[2]))
            elif op == 'ввод':
                self.read(first)
            elif op == 'вывод':
                for item in first:
                    text = self.display(item)
                    self.output_left -= len(text)
                    self.lines_left -= text.count('\n')
                    if self.output_left < 0 or self.lines_left < 0:
                        raise Problem(line, 'Слишком много вывода. Проверьте условие цикла.')
                    sys.stdout.write(text)
                sys.stdout.flush()
            elif op == 'branch':
                for condition, body in first:
                    if self.condition(condition):
                        self.block(body)
                        break
                else:
                    self.block(command[2])
            elif op == 'loop':
                self.repeat(*command[1:])
            elif op == 'утв' and not self.condition(first):
                raise Problem(line, 'Проверяемое условие не выполнено.')

    def execute(self, instructions):
        try:
            self.block(instructions)
        except (ExitLoop, Stop):
            pass
        except ZeroDivisionError:
            raise Problem(self.line, 'Деление на ноль.') from None
        except OverflowError:
            raise Problem(self.line, 'Число слишком велико.') from None
        except ValueError as error:
            text = str(error)
            if not text or text.isascii():
                text = 'Проверьте аргументы математической функции.'
            raise Problem(self.line, text) from None


def main(path, directory=None):
    actor = None
    message = ''
    try:
        if directory:
            actor = actors.read_input(directory)
        with path.open('rb') as stream:
            data = stream.read(MAX_FILE + 1)
        if len(data) > MAX_FILE:
            raise Unsupported(0, 'Размер программы превышает 512 КБ. ' + FULL)
        codec = 'utf-16' if data.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig'
        if codec == 'utf-8-sig' and len(data) >= 6 and len(data) % 2 == 0:
            lane = data[1:4096:2]
            if sum(b in (0, 4) for b in lane) >= 0.8 * len(lane):
                codec = 'utf-16-le'
        parsed = Parser(data.decode(codec), actor.kind if actor else None).program()
        Interpreter(actor).execute(parsed)
    except UnicodeError:
        message = 'Сохраните программу в кодировке UTF-8.'
    except RecursionError:
        message = 'Слишком сложное выражение или слишком много вложенных команд.'
    except OSError as error:
        message = f'Не удалось прочитать программу или обстановку. {error}'
    except Problem as error:
        message = f'КуМир (учебный режим). {error}'
    except ValueError as error:
        message = 'Проверьте обстановку исполнителя.' if str(error).isascii() else str(error)
    if directory:
        try:
            actors.write_result(directory, actor, message)
        except OSError:
            message = message or 'Не удалось записать результат исполнителя.'
    if message:
        print(message, file=sys.stderr)
    return int(bool(message))


def check():
    """Editor diagnostics. Parse the buffer once and never call the interpreter."""
    import json
    source = sys.stdin.buffer.read(MAX_FILE + 1)
    if len(source) > MAX_FILE or not source.strip():
        return
    try:
        parser = Parser(source.decode('utf-8-sig'))
        if len(parser.words) > 1:
            parser.program()
    except (Unsupported, UnicodeError, RecursionError):
        return
    except Problem as error:
        print(json.dumps([error.line or 1, 1, error.message, 'КуМир']))


if __name__ == '__main__':
    if sys.argv[1:] == ['--can-preview']:
        try:
            preview = sys.stdin.buffer.read(MAX_FILE + 1)
            if len(preview) > MAX_FILE:
                sys.exit(1)
            Parser(preview.decode('utf-8-sig')).program()
        except (Problem, ValueError, RecursionError):
            sys.exit(1)
        sys.exit(0)
    if sys.argv[1:] == ['--check']:
        check()
    elif len(sys.argv) == 4 and sys.argv[2] == '--actors':
        sys.exit(main(Path(sys.argv[1]), Path(sys.argv[3])))
    elif len(sys.argv) == 2:
        sys.exit(main(Path(sys.argv[1])))
    else:
        sys.exit('Укажите файл .kum или параметр --check.')
