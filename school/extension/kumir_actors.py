"""Headless classroom actors. A run consumes a field and returns a bounded trace."""
import json
import math
from pathlib import Path


MAX_TRACE = 20_000
MAX_COORD = 10_000_000
ACTORS = {'робот': 'robot', 'черепаха': 'turtle', 'чертежник': 'draftsman'}
# dx, dy, .fil wall bit on this cell, wall bit on its neighbour
MOVES = {
    'влево': (-1, 0, 1, 2), 'вправо': (1, 0, 2, 1),
    'вниз': (0, 1, 4, 8), 'вверх': (0, -1, 8, 4),
}
SIDES = {'слева': 'влево', 'справа': 'вправо', 'сверху': 'вверх', 'снизу': 'вниз'}
SENSORS = {f'{side} {what}' for side in SIDES for what in ('стена', 'свободно')} | {
    'клетка закрашена', 'клетка чистая', 'радиация', 'температура',
}
COLORS = {
    'прозрачный': '#00000000', 'белый': '#ffffff', 'черный': '#000000', 'серый': '#808080',
    'фиолетовый': '#ff00ff', 'синий': '#0000ff', 'голубой': '#add8e6', 'зеленый': '#00ff00',
    'желтый': '#ffff00', 'оранжевый': '#ffa500', 'красный': '#ff0000',
}
# Signatures: numbers, strings and colour names. No host methods are exposed.
COMMANDS = {
    'robot': {**dict.fromkeys(MOVES, ''), 'закрасить': ''},
    'turtle': {
        'вперед': 'n', 'назад': 'n', 'влево': 'n', 'вправо': 'n',
        'налево': 'n', 'направо': 'n',
        'опустить хвост': '', 'поднять хвост': '', 'выбрать чернила': 'p',
    },
    'draftsman': {
        'сместиться в точку': 'nn', 'сместиться на вектор': 'nn',
        'опустить перо': '', 'поднять перо': '', 'выбрать чернила': 'p',
        'написать': 'ns',
    },
}


def normalize(word):
    return word.lower().replace('ё', 'е')


def valid_int(number, low, high):
    if type(number) is not int or not low <= number <= high:
        raise ValueError('Проверьте размеры поля, координаты и стены Робота.')
    return number


def coordinate(value):
    if not math.isfinite(value) or abs(value) > MAX_COORD:
        raise ValueError('Слишком большое смещение исполнителя.')
    return round(value, 10)


def read_input(directory):
    with (directory / 'input.json').open('rb') as stream:
        data = stream.read(4 * 1024 * 1024 + 1)
    if len(data) > 4 * 1024 * 1024:
        raise ValueError('Слишком большой файл обстановки.')
    options = json.loads(data.decode('utf-8-sig'))
    if not isinstance(options, dict) or options.get('actor') not in ACTORS.values():
        raise ValueError('Выберите исполнителя для программы.')
    return Actor(options['actor'], options.get('field'))


def write_result(directory, actor, error):
    import tempfile
    result = actor.result() if actor else {
        'actor': '', 'steps': [], 'paths': [], 'labels': [], 'x': 0, 'y': 0,
        'angle': 0, 'pen': False, 'truncated': False,
    }
    if error:
        result['error'] = error
    # The reader must see either the old complete result or the new complete result.
    with tempfile.NamedTemporaryFile('w', encoding='utf-8', dir=directory, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(result, stream, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
        except Exception:
            stream.close()
            temporary.unlink(missing_ok=True)
            raise
    try:
        temporary.replace(directory / 'result.json')
    finally:
        temporary.unlink(missing_ok=True)


class Actor:
    def __init__(self, kind, field=None):
        self.kind = kind
        self.x = self.y = 0
        self.angle = 90 if kind == 'turtle' else 0
        self.pen = False
        self.color = COLORS['черный']
        self.steps, self.paths, self.labels = [], [], []
        self.label_chars = 0
        self.truncated = False
        if kind == 'robot':
            self.configure(field if field is not None else {'width': 10, 'height': 8, 'x': 5, 'y': 4})

    def configure(self, field):
        if not isinstance(field, dict):
            raise ValueError('Ожидается поле Робота.')
        self.width = valid_int(field.get('width'), 1, 100)
        self.height = valid_int(field.get('height'), 1, 100)
        self.x, self.y = self.position(field)
        cells = field.get('cells', [])
        if not isinstance(cells, list) or len(cells) > self.width * self.height:
            raise ValueError('Неверное количество клеток поля Робота.')
        self.cells = {}
        for cell in cells:
            if not isinstance(cell, dict):
                raise ValueError('Не удалось прочитать клетку поля.')
            loc = self.position(cell)
            if loc in self.cells:
                raise ValueError('Клетка поля указана дважды.')
            state = {'x': loc[0], 'y': loc[1], 'walls': valid_int(cell.get('walls', 0), 0, 15)}
            for name in ('mark', 'painted'):
                value = cell.get(name, False)
                if type(value) is not bool:
                    raise ValueError('Недопустимая отметка клетки.')
                state[name] = value
            for name in ('top', 'bottom'):
                value = cell.get(name, '')
                if type(value) is not str or len(value) > 1 or (value and (
                        value.isspace() or not value.isprintable() or value == '$' or ord(value) > 65535)):
                    raise ValueError('Проверьте символы поля Робота.')
                state[name] = value
            for name, low in (('temperature', -273), ('radiation', 0)):
                value = cell.get(name, 0)
                if type(value) not in (int, float) or not low <= value <= 1e308:
                    raise ValueError('Проверьте температуру и радиацию в клетке.')
                state[name] = float(value)
            self.cells[loc] = state

    def position(self, cell):
        return valid_int(cell.get('x'), 0, self.width - 1), valid_int(cell.get('y'), 0, self.height - 1)

    def wall(self, direction):
        dx, dy, here, there = MOVES[direction]
        nx, ny = self.x + dx, self.y + dy
        return bool(
            not (0 <= nx < self.width and 0 <= ny < self.height) or
            self.cells.get((self.x, self.y), {}).get('walls', 0) & here or
            self.cells.get((nx, ny), {}).get('walls', 0) & there
        )

    def sense(self, name):
        cell = self.cells.get((self.x, self.y), {})
        if name in ('радиация', 'температура'):
            return cell.get('radiation' if name == 'радиация' else 'temperature', 0.0)
        if name in ('клетка чистая', 'клетка закрашена'):
            return cell.get('painted', False) == (name == 'клетка закрашена')
        side, test = name.split()
        return self.wall(SIDES[side]) == (test == 'стена')

    def record(self, history, entry):
        if len(self.steps) + len(self.paths) + len(self.labels) < MAX_TRACE:
            history.append(entry)
        else:
            self.truncated = True

    def robot(self, command, line):
        paint = command == 'закрасить'
        if paint:
            cell = self.cells.setdefault((self.x, self.y), {
                'x': self.x, 'y': self.y, 'walls': 0, 'mark': False,
                'temperature': 0, 'radiation': 0, 'top': '', 'bottom': '',
            })
            cell['painted'] = True
        else:
            if self.wall(command):
                side = next(k for k, v in SIDES.items() if v == command)
                raise ValueError(f'Робот не может идти {command}. {side.capitalize()} стена.')
            dx, dy = MOVES[command][:2]
            self.x += dx
            self.y += dy
        self.record(self.steps, [self.x, self.y, paint, line])

    def perform(self, command, args, line):
        if self.kind == 'robot':
            self.robot(command, line)
            return
        if command == 'выбрать чернила':
            self.color = COLORS[normalize(args[0])]
            return
        if command in ('опустить хвост', 'поднять хвост', 'опустить перо', 'поднять перо'):
            self.pen = command.startswith('опустить')
            return
        if command == 'написать':
            width, text = args
            if width <= 0:
                raise ValueError('Ширина надписи должна быть положительной.')
            # A caption advances the drawing pen without drawing a baseline.
            end = coordinate(self.x + width)
            width = coordinate(width)
            self.label_chars += len(text)
            if self.label_chars <= 65536:
                self.record(self.labels, [self.x, self.y, width, text, self.color, line, len(self.paths)])
            else:
                self.truncated = True
            self.x = end
            return
        if command in ('вправо', 'направо', 'влево', 'налево'):
            turn = -args[0] if command in ('вправо', 'направо') else args[0]
            self.angle = (self.angle + turn) % 360
            return
        if self.kind == 'turtle':
            distance = -args[0] if command == 'назад' else args[0]
            angle = math.radians(self.angle)
            x = self.x + distance * math.cos(angle)
            y = self.y + distance * math.sin(angle)
        elif command == 'сместиться в точку':
            x, y = args
        else:
            x, y = self.x + args[0], self.y + args[1]
        x, y = coordinate(x), coordinate(y)
        self.record(self.paths, [self.x, self.y, x, y, self.color if self.pen else None, line])
        self.x, self.y = x, y

    def result(self):
        data = {
            'actor': self.kind, 'steps': self.steps, 'paths': self.paths, 'labels': self.labels,
            'x': self.x, 'y': self.y, 'angle': self.angle, 'pen': self.pen, 'truncated': self.truncated,
        }
        if self.kind == 'robot':
            data['field'] = {'width': self.width, 'height': self.height, 'x': self.x,
                             'y': self.y, 'cells': list(self.cells.values())}
        return data
