'use strict';

// Each lesson opens as an independent, editable file. No network, packages or setup.
module.exports = [
  {
    id: 'py-hello',
    language: 'python',
    title: 'Привет, космос!',
    description: 'Выведи приветствие и подставь в него своё имя.',
    filename: 'hello.py',
    source: `# Запусти программу. Потом замени «космос» своим именем и запусти снова.
name = "космос"
print(f"Привет, {name}!")
`,
  },
  {
    id: 'py-tickets',
    language: 'python',
    title: 'Билеты в планетарий',
    description: 'Введи количество билетов и посчитай стоимость всей покупки.',
    filename: 'tickets.py',
    source: `# Введи 3 в терминале и нажми Enter. Должно получиться 450 рублей.
# Измени цену так, чтобы три билета стоили 600 рублей.
price = 150
answer = input("Сколько билетов? ")

if answer.isdecimal() and len(answer) <= 3 and int(answer) > 0:
    count = int(answer)
    print("К оплате", price * count, "рублей")
else:
    print("Введи целое число от 1 до 999.")
`,
  },
  {
    id: 'py-stairs',
    language: 'python',
    title: 'Лестница из звёзд',
    description: 'Нарисуй фигуру с помощью цикла и попробуй перевернуть её.',
    filename: 'stars.py',
    source: `# Попробуй сделать 8 ступенек.
# Затем замени число звёзд в каждой строке на height - step + 1.
height = 5

for step in range(1, height + 1):
    stars = "*" * step
    print(stars)
`,
  },
  {
    id: 'js-fuel',
    language: 'javascript',
    title: 'Запас топлива',
    description: 'Вычисли, сколько топлива осталось у ракеты после старта.',
    filename: 'fuel.js',
    source: `// Измени расход так, чтобы после старта осталось ровно 50 литров.
const fuel = 120;
const used = 40;
const left = fuel - used;

console.log("Осталось литров", left);
`,
  },
  {
    id: 'js-landing',
    language: 'javascript',
    title: 'Мягкая посадка',
    description: 'Проверь скорость корабля и реши, пора ли включать тормоза.',
    filename: 'landing.js',
    source: `// Проверь, что напечатает программа при скоростях 1, 3 и 7.
const speed = 5; // метры в секунду
const limit = 3;

if (speed <= limit) {
  console.log("Можно садиться");
} else {
  console.log("Нужно снизить скорость на", speed - limit, "м/с");
}
`,
  },
  {
    id: 'js-score',
    language: 'javascript',
    title: 'Собери все звёзды',
    description: 'Сложи очки за несколько уровней игры и открой бонусный уровень.',
    filename: 'score.js',
    source: `// Добавь в конец массива результат ещё одного уровня.
// Подбери его так, чтобы открыть бонусный уровень.
const stars = [4, 7, 3, 5];
let total = 0;

for (const points of stars) {
  total += points;
}

console.log("Собрано звёзд", total);
if (total >= 25) {
  console.log("Бонусный уровень открыт!");
}
`,
  },
  {
    id: 'ts-signal',
    language: 'typescript',
    title: 'Сигнал с орбиты',
    description: 'Укажи название станции и номер витка с помощью разных типов.',
    filename: 'signal.ts',
    source: `// Замени название станции и увеличь номер витка на один.
// Строки пишем в кавычках, числа — без них.
const station: string = "Маяк";
const orbit: number = 7;

console.log("Станция", station);
console.log("Виток №", orbit);
`,
  },
  {
    id: 'ts-time',
    language: 'typescript',
    title: 'Таймер полёта',
    description: 'Напиши функцию, которая переводит минуты в секунды.',
    filename: 'flight.ts',
    source: `// Узнай, сколько секунд длится полёт в 12,5 минуты.
// В коде разделяй целую и дробную части точкой.
function seconds(minutes: number): number {
  return minutes * 60;
}

console.log("Время в секундах", seconds(5));
`,
  },
  {
    id: 'ts-crew',
    language: 'typescript',
    title: 'Экипаж корабля',
    description: 'Собери список участников и выбери тех, кто готов к старту.',
    filename: 'crew.ts',
    source: `// Добавь в экипаж ещё одного участника. Измени готовность Лены.
type Pilot = {
  name: string;
  ready: boolean;
};

const crew: Pilot[] = [
  { name: "Амир", ready: true },
  { name: "Лена", ready: false },
  { name: "Маша", ready: true },
];

for (const pilot of crew) {
  if (pilot.ready) {
    console.log("На борт приглашён пилот", pilot.name);
  }
}
`,
  },
  {
    id: 'cpp-orbits',
    language: 'cpp',
    title: 'Витки вокруг Земли',
    description: 'Посчитай полные обороты спутника за сутки.',
    filename: 'orbits.cpp',
    source: `#include <iostream>

int main() {
    // Измени время одного витка на 100 минут. Сколько целых витков получится?
    const int minutesPerDay = 24 * 60;
    const int orbitMinutes = 90;
    const int orbits = minutesPerDay / orbitMinutes;
    std::cout << "Витков за сутки — " << orbits << '\\n';
    return 0;
}
`,
  },
  {
    id: 'cpp-capsules',
    language: 'cpp',
    title: 'Капсулы для экипажа',
    description: 'Введи число пассажиров и узнай, сколько капсул им нужно.',
    filename: 'capsules.cpp',
    source: `#include <iostream>

int main() {
    // Сначала введи 7. Затем увеличь число мест в капсуле до 4 и сравни результаты.
    const int seats = 3;
    int people = 0;
    std::cout << "Сколько пассажиров? ";
    if (!(std::cin >> people) || people < 1 || people > 100) {
        std::cout << "Введи целое число от 1 до 100.\\n";
        return 0;
    }

    // Если есть остаток, понадобится ещё одна капсула.
    int capsules = people / seats;
    if (people % seats != 0) {
        ++capsules;
    }
    std::cout << "Нужно капсул — " << capsules << '\\n';
    return 0;
}
`,
  },
  {
    id: 'cpp-launch',
    language: 'cpp',
    title: 'Обратный отсчёт',
    description: 'Напечатай числа перед стартом и измени шаг цикла.',
    filename: 'launch.cpp',
    source: `#include <iostream>

int main() {
    // Начни с 10. Попробуй заменить --i на i -= 2.
    for (int i = 5; i > 0; --i) {
        std::cout << i << " ";
    }
    std::cout << "Старт!\\n";
    return 0;
}
`,
  },
  {
    id: 'sql-planets',
    language: 'sql',
    title: 'Каталог планет',
    description: 'Запроси названия планет и добавь к ним расстояние от Солнца.',
    filename: 'planets.sql',
    source: `-- В таблице указано среднее расстояние от Солнца в миллионах километров.
-- В строке SELECT поставь после name запятую и допиши million_km.
WITH planets(name, million_km) AS (
    VALUES ('Меркурий', 58), ('Венера', 108), ('Земля', 150), ('Марс', 228)
)
SELECT name
FROM planets
ORDER BY million_km;
`,
  },
  {
    id: 'sql-moons',
    language: 'sql',
    title: 'Поиск спутников',
    description: 'Найди спутники Марса с помощью условия WHERE.',
    filename: 'moons.sql',
    source: `-- Выведи спутники Юпитера вместо спутников Марса.
WITH moons(name, planet) AS (
    VALUES ('Луна', 'Земля'),
           ('Европа', 'Юпитер'),
           ('Фобос', 'Марс'),
           ('Ио', 'Юпитер'),
           ('Деймос', 'Марс')
)
SELECT name, planet
FROM moons
WHERE planet = 'Марс'
ORDER BY name;
`,
  },
  {
    id: 'sql-points',
    language: 'sql',
    title: 'Турнир роботов',
    description: 'Сгруппируй результаты по командам и составь таблицу мест.',
    filename: 'tournament.sql',
    source: `-- Измени число очков за последний раунд так, чтобы победил «Вектор».
WITH rounds(team, points) AS (
    VALUES ('Орбита', 4), ('Вектор', 6), ('Орбита', 7), ('Вектор', 3)
)
SELECT team AS Команда, SUM(points) AS Очки
FROM rounds
GROUP BY team
ORDER BY Очки DESC, Команда;
`,
  },
  {
    id: 'html-postcard',
    language: 'html',
    title: 'Открытка из космоса',
    description: 'Создай страницу с заголовком и измени цвет ночного неба.',
    filename: 'postcard.html',
    source: `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Открытка</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: #102139;
      color: #b2ffe3;
      font: 20px system-ui, sans-serif;
      text-align: center;
    }
    h1 { font-size: clamp(32px, 7vw, 84px); }
  </style>
</head>
<body>
  <!-- Впиши своё имя в h1 и замени цвет фона background на #413270. -->
  <main>
    <p>✦　·　✧　·　✦</p>
    <h1>Привет с Луны!</h1>
    <p>До Земли примерно 384 400 км.</p>
  </main>
</body>
</html>
`,
  },
  {
    id: 'html-facts',
    language: 'html',
    title: 'Секреты Луны',
    description: 'Сделай интерактивную викторину с раскрывающимися ответами.',
    filename: 'quiz.html',
    source: `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Викторина</title>
  <style>
    body {
      max-width: 560px;
      margin: 10vh auto;
      padding: 16px;
      background: #f0f3ff;
      color: #24305a;
      font: 18px system-ui, sans-serif;
    }
    details {
      margin: 12px 0;
      padding: 20px;
      border-radius: 14px;
      background: white;
    }
    summary { cursor: pointer; font-weight: bold; }
    details[open] { background: #c3f7de; }
  </style>
</head>
<body>
  <h1>Что ты знаешь о Луне?</h1>
  <!-- Нажми на вопрос в браузере. Затем добавь свой блок details. -->
  <details>
    <summary>Луна светит сама?</summary>
    <p>Нет, она отражает солнечный свет.</p>
  </details>
  <details>
    <summary>Сколько спутников у Земли?</summary>
    <p>Один постоянный естественный спутник — Луна.</p>
  </details>
</body>
</html>
`,
  },
  {
    id: 'html-gallery',
    language: 'html',
    title: 'Галерея планет',
    description: 'Размести карточки в сетке и нарисуй новую планету на CSS.',
    filename: 'gallery.html',
    source: `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Галерея планет</title>
  <style>
    body {
      max-width: 880px;
      margin: 10vh auto;
      padding: 16px;
      font: 18px system-ui, sans-serif;
      color: white;
      background: #111827;
    }
    main {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 16px;
    }
    article {
      text-align: center;
      border-radius: 18px;
      background: #20304c;
      padding: 32px 8px;
    }
    .planet {
      width: 120px;
      height: 120px;
      border-radius: 50%;
      margin: 0 auto 24px;
      box-shadow: inset -26px -18px 22px #0007;
    }
    .earth { background: linear-gradient(40deg, #41bd77, #46a6ff); }
    .mars { background: linear-gradient(40deg, #b94220, #ffbe76); }
  </style>
</head>
<body>
  <h1>Солнечная система</h1>
  <!-- Добавь третью карточку для Венеры и задай ей свой цвет в классе .venus. -->
  <main>
    <article><div class="planet earth"></div>Земля</article>
    <article><div class="planet mars"></div>Марс</article>
  </main>
</body>
</html>
`,
  },
];
