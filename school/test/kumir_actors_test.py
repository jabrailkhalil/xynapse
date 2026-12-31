"""CLI and host integration tests for the three teaching actors."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


EXT = Path(__file__).resolve().parents[1] / 'extension'
PYTHON = os.environ.get('XY_TEST_PYTHON', sys.executable)


def program(body, actor='', after=''):
    declaration = 'использовать ' + actor + '\n' if actor else ''
    return declaration + 'алг\nнач\n' + body + '\nкон\n' + after


class ActorTests(unittest.TestCase):
    def launch(self, actor, source, field=None, *, error=None, integrated=False, raw=None):
        with tempfile.TemporaryDirectory(prefix='Исполнитель & ') as tmp:
            directory = Path(tmp)
            path = directory / 'запуск №1.kum'
            path.write_text(source, encoding='utf-8-sig')
            (directory / 'kumir_actors.py').write_text('raise Exception("wrong import")')
            original = raw if raw is not None else json.dumps({'actor': actor, 'field': field})
            (directory / 'input.json').write_text(original, encoding='utf-8')
            result = directory / 'result.json'
            result.write_text('old', encoding='utf-8')
            before = set(directory.iterdir())
            args = [PYTHON, '-I', '-B', '-X', 'utf8', '-u']
            env = dict(os.environ, XY_LIGHT_SOURCE=str(path), XY_LIGHT_KUMIR_DIR=tmp)
            if integrated:
                args += [EXT / 'school_runner.py']
            else:
                args += [EXT / 'kumir_runner.py', path, '--actors', directory]
            proc = subprocess.run(args, env=env, cwd=tmp, input='', capture_output=True,
                                  encoding='utf-8', timeout=10)
            self.assertNotIn('Traceback', proc.stderr)
            self.assertEqual(before, set(directory.iterdir()))
            self.assertEqual(original, (directory / 'input.json').read_text(encoding='utf-8'))
            data = json.loads(result.read_text(encoding='utf-8'))
            self.assertEqual(proc.returncode, int(bool(error)), proc.stderr)
            if error:
                self.assertIn(error, data['error'])
                self.assertIn(error, proc.stderr)
            else:
                self.assertNotIn('error', data)
                self.assertEqual(data['actor'], actor)
            return data, proc.stdout

    def test_robot_host(self):
        data, out = self.launch('robot', program('нц пока справа свободно\nвправо\nзакрасить\nкц\n'
                                'вывод справа стена, " ", клетка закрашена', 'Робот'), integrated=True)
        self.assertIn('да да', out)
        self.assertEqual(data['steps'][0], [6, 4, False, 5])
        self.assertEqual(data['steps'][-1], [9, 4, True, 6])
        self.assertEqual((data['field']['width'], data['field']['height']), (10, 8))
        self.assertEqual(len(data['field']['cells']), 4)
        self.assertFalse(data['truncated'])

    def test_both_sides_of_each_wall(self):
        for move, test, dx, dy, near, far in [
            ('вправо', 'справа', 1, 0, 2, 1), ('влево', 'слева', -1, 0, 1, 2),
            ('вверх', 'сверху', 0, -1, 8, 4), ('вниз', 'снизу', 0, 1, 4, 8),
        ]:
            src = program(f'утв {test} стена и не {test} свободно\nзакрасить\n{move}')
            for x, y, bit in [(1, 1, near), (1 + dx, 1 + dy, far)]:
                with self.subTest(move=move, bit=bit):
                    field = dict(width=3, height=3, x=1, y=1, cells=[dict(x=x, y=y, walls=bit)])
                    data, _ = self.launch('robot', src, field, error='стена')
                    self.assertIn('Строка 5.', data['error'])
                    self.assertEqual(data['steps'], [[1, 1, True, 4]])
                    self.assertEqual((data['x'], data['y']), (1, 1))

    def test_edges_and_sensors(self):
        field = dict(width=1, height=1, x=0, y=0,
                     cells=[dict(x=0, y=0, temperature=-5, radiation=3, mark=True, top='Я', bottom='4')])
        data, out = self.launch('robot', program('утв слева стена и справа стена и сверху стена и снизу стена\n'
                                'если клетка не закрашена и клетка чистая то закрасить все\n'
                                'вывод температура, " ", радиация'), field)
        self.assertEqual(out, '-5 3')
        cell = data['field']['cells'][0]
        self.assertTrue(cell['painted'] and cell['mark'])
        self.assertEqual((cell['top'], cell['bottom']), ('Я', '4'))

    def test_turtle(self):
        data, _ = self.launch('turtle', program(
            'вперёд(3)\nопустить хвост\nвыбрать чернила(синий)\n'
            'нц 4 раза\nвперед(6)\nвправо(90)\nкц\nподнять хвост\nназад(3)', 'Черепаха'))
        self.assertEqual(data['paths'][0], [0, 0, 0, 3, None, 4])
        self.assertEqual(data['paths'][2], [0, 9, 6, 9, '#0000ff', 8])
        self.assertEqual((data['x'], data['y'], data['angle'], data['pen']), (0, 0, 90, False))
        self.assertEqual(len(data['paths']), 6)

    def test_turtle_exam_dialect(self):
        data, _ = self.launch('turtle', program(
            'Опустить хвост\nВперёд 2\nНаправо 90\nВперед 3\nНалево 90\nНазад 1'))
        self.assertEqual((data['x'], data['y'], data['angle']), (3, 1, 90))

    def test_draftsman(self):
        for actor in ('Чертежник', 'Чертёжник'):
            data, _ = self.launch('draftsman', program(
                'цвет краска=красный\nвыбрать чернила(краска)\nсместиться в точку(-2, 3.5)\n'
                'опустить перо\nсместиться на вектор(3, -1)\nнаписать(5, "<А>")\n'
                'поднять перо\nсместиться в точку(0, 0)', actor))
            self.assertEqual(data['paths'][1], [-2, 3.5, 1, 2.5, '#ff0000', 8])
            self.assertEqual(data['labels'], [[1, 2.5, 5, '<А>', '#ff0000', 9, 2]])
            self.assertEqual(data['paths'][2][:5], [6, 2.5, 0, 0, None])
            self.assertFalse(data['pen'])

    def test_actor_procedure(self):
        data, _ = self.launch('robot', program('нц пока можно идти\nшагнуть с закраской\nкц', 'Робот',
            'алг лог можно идти\nнач\nзнач:=справа свободно\nкон\n'
            'алг шагнуть с закраской\nнач\nвправо\nзакрасить\nкон\n'
        ))
        self.assertEqual(data['steps'][-1][:3], [9, 4, True])

    def test_reject_invalid_field_and_wrong_actor(self):
        for field in (dict(width=0, height=8, x=0, y=0), dict(width=2, height=2, x=2, y=0),
                      dict(width=1, height=1, x=0, y=0, cells=[dict(x=0, y=0, walls=16)])):
            self.launch('robot', program('вправо'), field, error='стены')
        self.launch('robot', program('вправо'), raw='{', error='обстановку')
        self.launch('robot', program('вперед(5)', 'Черепаха'), error='одного исполнителя')

    def test_errors_leave_a_complete_result(self):
        data, _ = self.launch('robot', program('закрасить\nвывод (2'), error='Ожидается')
        self.assertEqual(data['steps'], [])
        data, _ = self.launch('draftsman', program('опустить перо\nсместиться в точку(1,1)\nвывод 1/0'), error='ноль')
        self.assertEqual(len(data['paths']), 1)
        self.launch('turtle', program('вперед(100000000)'), error='смещение')
        self.launch('draftsman', program('выбрать чернила("url(...)")'), error='цвета')

    def test_history_limit_keeps_final_state(self):
        data, _ = self.launch('turtle', program('нц 20005 раз\nвперед(1)\nкц'))
        self.assertEqual(len(data['paths']), 20000)
        self.assertEqual(data['y'], 20005)
        self.assertTrue(data['truncated'])


if __name__ == '__main__':
    unittest.main()
