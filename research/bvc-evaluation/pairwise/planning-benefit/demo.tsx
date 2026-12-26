// The esbuild entry point resolves the following imports in the GUI source folder.
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { SunIcon, MoonIcon, ArrowDownIcon } from "@heroicons/react/24/outline";
import { Wordmark } from "./PlannerWelcome";
import { StudyReplay } from "./StudyReplay";
import record from "./study.record.json";
import { aggregate, numberRu, rate } from "./voteMetrics";

const measurements = [...record.models]
  .reverse()
  .map(({ name, id, cases }) => ({ name, id, ...aggregate(cases) }));

function App() {
  const [light, setLight] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const intro = measurements[0];
  return (
    <div id="canvas" className={light ? "xy-paper" : "night"}>
      <main className="presentation bvc-theme">
        <section className="guide">
          <div className="brandline">
            <div className="logotype">
              <span>
                <Wordmark />
              </span>
              Xynapse
            </div>
            <span className="build">План BVC · 1.1.4</span>
            <button
              type="button"
              className="theme"
              onClick={() => setLight((v) => !v)}
              aria-label={light ? "Тёмная тема" : "Светлая тема"}
            >
              {light ? <MoonIcon /> : <SunIcon />}
            </button>
          </div>
          <div className="intro">
            <h1>
              Тот же выбор.
              <br />
              <em>Меньше запросов.</em>
            </h1>
            <p>
              Планировщик сравнивает варианты архитектуры попарно. Как только
              оставшиеся ответы уже не могут сменить победителя, BVC
              останавливается.
            </p>
            <a className="mobile-link" href="#replay">
              <ArrowDownIcon />
              Открыть пример
            </a>
          </div>
          <section className="results" aria-labelledby="measured">
            <h2 id="measured">Сколько сравнений понадобилось</h2>
            <div className="exhaustive">
              <span>Полный опрос · {intro.total} задач</span>
              <strong>{intro.full}</strong>
            </div>
            <div className="bar base" aria-hidden="true" />
            {measurements.map((s) => (
              <div className="result" key={s.id}>
                <div className="tally">
                  <b>{s.name}</b>
                  <strong>{s.used}</strong>
                  <span>−{rate(s.saved, s.full)}%</span>
                </div>
                <div className="bar" aria-hidden="true">
                  <div style={{ width: (100 * s.used) / s.full + "%" }} />
                </div>
                <div className="usage">
                  <span>
                    {numberRu(s.usedTokens)} из {numberRu(s.allTokens)} токенов
                  </span>
                  <span>
                    {s.matched}/{s.total} совпадений
                  </span>
                </div>
              </div>
            ))}
          </section>
          <div className="method">
            <p>
              Здесь сравнивается только голосование по готовым вариантам. Для
              проверки мы получили все ответы обеих моделей и посчитали, сколько
              из них потребовалось BVC.
            </p>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-controls="rules"
            >
              {expanded ? "Свернуть пояснение" : "Как читать результаты"}
            </button>
            <div id="rules" hidden={!expanded}>
              <p>
                Совпадение означает один и тот же выбор BVC и полного опроса на
                ответах одной модели. При равном счёте выигрывает более ранний
                вариант. Ничья за первое место встретилась в{" "}
                {measurements[0].ties} задачах у DeepSeek и в{" "}
                {measurements[1].ties} у Qwen.
              </p>
              <p>
                Токены посчитаны по входу и выходу каждого сравнения. Задачи
                подготовлены для этой демонстрации. Расход на создание планов,
                время работы и качество кода здесь не измерялись.
              </p>
              <details className="credits">
                <summary>Лицензии и авторство</summary>
                <pre lang="en" tabIndex={0}>
                  {document.getElementById("notices")!.textContent}
                </pre>
              </details>
            </div>
          </div>
        </section>
        <section
          className="arch-modal bvc-theme xy-replay"
          id="replay"
          aria-label="Интерактивная запись сравнений"
          tabIndex={-1}
          onClickCapture={(e) => {
            if (
              e.target instanceof Element &&
              e.target.closest(".xy-rows button") &&
              window.matchMedia("(max-width:900px)").matches
            ) {
              const area = e.currentTarget;
              requestAnimationFrame(() => {
                area.focus({ preventScroll: true });
                area.scrollIntoView({ block: "start" });
              });
            }
          }}
        >
          <StudyReplay />
        </section>
      </main>
    </div>
  );
}
createRoot(document.getElementById("app")!).render(<App />);
