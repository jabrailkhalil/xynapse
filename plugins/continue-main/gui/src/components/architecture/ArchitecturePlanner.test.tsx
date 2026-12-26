import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { updateConfig } from "../../redux/slices/configSlice";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  IdeMessengerContext,
  type IIdeMessenger,
} from "../../context/IdeMessenger";
import { getRootStateWithXynapse } from "../../redux/thunks/streamResponseTestUtils";
import { createMockStore } from "../../util/test/mockStore";
import { ArchitecturePlanner } from "./ArchitecturePlanner";
import { example } from "./blueprint";

let editor: Editor;
let testStore: ReturnType<typeof createMockStore>;
let hidePlanner: (hidden: boolean) => void;

function switchChatModel() {
  const cfg = getRootStateWithXynapse().config.config;
  act(() => {
    testStore.dispatch(
      updateConfig({
        ...cfg,
        selectedModelByRole: {
          ...cfg.selectedModelByRole,
          chat: {
            ...cfg.selectedModelByRole.chat!,
            title: "Вторая модель",
            model: "second-model",
          },
        },
      }),
    );
  });
}
const click = (text: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name: text }));
const fill = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const disabled = (name: RegExp) =>
  (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;
function setup(
  reply: () => Promise<string> = async () => {
    throw Error("unexpected model call");
  },
) {
  const store = createMockStore(getRootStateWithXynapse());
  testStore = store;
  const stream = vi.fn(async function* (
    _request: object,
    _signal: AbortSignal,
  ) {
    yield [{ role: "assistant", content: await reply() }];
  });
  const messenger = Object.assign(store.mockIdeMessenger, {
    llmStreamChat: stream,
  });
  editor = new Editor({
    extensions: [Document, Paragraph, Text],
    content: "<p>Мой текст</p>",
  });
  const planner = (hidden: boolean) => (
    <Provider store={store}>
      <IdeMessengerContext.Provider
        value={messenger as unknown as IIdeMessenger}
      >
        <ArchitecturePlanner editor={editor} hidden={hidden} />
      </IdeMessengerContext.Provider>
    </Provider>
  );
  const view = render(planner(false));
  hidePlanner = (hidden) => view.rerender(planner(hidden));
  click("BVC · Планирование");
  return stream;
}
afterEach(() => {
  cleanup();
  editor?.destroy();
  vi.restoreAllMocks();
});
describe("ArchitecturePlanner", () => {
  // jsdom does not implement native modal behavior. The Chromium suite exercises it separately.
  function open(reply?: () => Promise<string>) {
    const proto = HTMLDialogElement.prototype;
    const originals = ["showModal", "close"].map((k) =>
      Object.getOwnPropertyDescriptor(proto, k),
    );
    Object.defineProperties(proto, {
      showModal: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = true;
        },
      },
      close: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = false;
        },
      },
    });
    restore = () =>
      ["showModal", "close"].forEach((k, i) => {
        const original = originals[i];
        if (original) Object.defineProperty(proto, k, original);
        else Reflect.deleteProperty(proto, k);
      });
    return setup(reply);
  }
  let restore: () => void;
  afterEach(() => {
    cleanup();
    restore?.();
  });
  it("closes a nested replay on Escape without losing the open draft", () => {
    const stream = open();
    fill("Задача для планирования", "Заменить адаптер без простоя");
    click(/Как работает BVC/);
    const demo = screen.getByRole("dialog", { name: "Демонстрация BVC" });
    fireEvent(demo, new Event("cancel", { bubbles: true, cancelable: true }));
    expect(
      screen.queryByRole("dialog", { name: "Демонстрация BVC" }),
    ).toBeNull();
    expect(
      screen.getByRole("dialog", { name: "Планирование архитектуры" }),
    ).toBeTruthy();
    expect(
      screen.getByDisplayValue("Заменить адаптер без простоя"),
    ).toBeTruthy();
    expect(stream).not.toHaveBeenCalled();
  });
  it("offers a local example or manual planning in the footer without a chat model", () => {
    const stream = open();
    const cfg = getRootStateWithXynapse().config.config;
    act(() => {
      testStore.dispatch(
        updateConfig({
          ...cfg,
          modelsByRole: { ...cfg.modelsByRole, chat: [] },
          selectedModelByRole: { ...cfg.selectedModelByRole, chat: null },
        }),
      );
    });
    const mainAction = () =>
      document.querySelector("dialog footer .arch-main")?.textContent?.trim();
    expect(mainAction()).toBe("Пример без запросов");
    click("Пример без запросов");
    expect(disabled(/Сравнить в BVC/)).toBe(true);
    fireEvent.click(screen.getAllByRole("radio")[0]);
    click("Проверить план");
    expect(screen.getByText("Проверьте итоговый план")).toBeTruthy();
    click("1. Задача");
    fill("Задача для планирования", "Новый план без сети");
    expect(mainAction()).toBe("Составить вручную");
    click("Составить вручную");
    expect(screen.getByDisplayValue("Новый план без сети")).toBeTruthy();
    expect(stream).not.toHaveBeenCalled();
  });

  it("allows all directed comparisons by default and respects a lower user limit", () => {
    const stream = open();
    click("Пример без запросов");
    const limit = () =>
      (screen.getByLabelText(/Лимит сравнений/) as HTMLSelectElement).value;
    expect(limit()).toBe("2");
    click("Вариант");
    expect(limit()).toBe("6");
    click("Вариант");
    expect(limit()).toBe("12");
    fill(/Лимит сравнений/, "8");
    fill("Цель", "Уточнённая цель");
    expect(limit()).toBe("8");
    expect(stream).not.toHaveBeenCalled();
  });
  it("preserves the current draft when Edit hides the planner but cancels active work", async () => {
    let finish!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const stream = open(() => pending);
    click("Пример без запросов");
    fill("Цель", "Проверить отмену");
    click(/Пересобрать/);
    hidePlanner(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "BVC · Планирование" }),
    ).toBeNull();
    expect(stream.mock.calls[0][1].aborted).toBe(true);
    hidePlanner(false);
    click("BVC · Планирование");
    await act(async () => {
      finish(JSON.stringify(example()));
      await pending;
    });
    expect(screen.getByDisplayValue("Проверить отмену")).toBeTruthy();
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it("describes prerequisites and optional checks to assistive technology", () => {
    open();
    click("Пример без запросов");
    const final = () =>
      screen.getByRole("button", {
        name: /^Этап 4 /,
        description: /После 2, 3/,
      });
    expect(final().getAttribute("aria-describedby")?.split(" ")).toHaveLength(
      2,
    );
    click("Проверки");
    const described = final().getAttribute("aria-describedby")!.split(" ");
    expect(described).toHaveLength(3);
    expect(document.getElementById(described[2])?.textContent).toBe(
      example().steps[3].check,
    );
  });

  it("can edit offline, save the draft on close, and insert only approved plain text at the end", () => {
    const stream = open();
    click("Пример без запросов");
    expect(disabled(/Проверить план/)).toBe(true);
    fireEvent.click(screen.getAllByRole("radio")[1]);
    click(/Этап 1 /);
    fill("Что сделать", "<b>буквально</b>");
    click("Закрыть план");
    click("BVC · Планирование");
    click(/Проверить план/);
    const preview = document.querySelector("dialog pre")!.textContent!;
    expect(preview).toContain("Локальный шлюз");
    expect(preview).not.toContain("Адаптер внутри IDE");
    expect(disabled(/Вставить в чат/)).toBe(true);
    fireEvent.click(screen.getByLabelText(/Я проверил/));
    click("Закрыть план");
    click("BVC · Планирование");
    expect(disabled(/Вставить в чат/)).toBe(true);
    fireEvent.click(screen.getByLabelText(/Я проверил/));
    click("Вставить в чат");
    expect(editor.getText({ blockSeparator: "\n" })).toBe(
      "Мой текст\n" + preview,
    );
    expect(editor.getHTML()).toContain("&lt;b&gt;");
    expect(stream).not.toHaveBeenCalled();
  });
  it("does not apply a late response after stop or clear the existing plan", async () => {
    let finish!: (value: string) => void;
    const response = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const stream = open(() => response);
    click("Пример без запросов");
    click(/Пересобрать/);
    click("Остановить");
    expect(stream.mock.calls[0][1].aborted).toBe(true);
    await act(async () => {
      finish(JSON.stringify({ ...example(), goal: "late" }));
      await response;
    });
    expect(screen.queryByDisplayValue("late")).toBeNull();
    expect(screen.getByDisplayValue(example().goal)).toBeTruthy();
    expect(editor.getText()).toBe("Мой текст");
  });
  it("allows explicit recovery of malformed JSON without extra model calls", async () => {
    const stream = open(async () => "{");
    fill("Задача для планирования", "Схема");
    click(/Построить карту/);
    await screen.findByLabelText("Исправить ответ модели");
    fill("Исправить ответ модели", JSON.stringify(example()));
    click("Проверить JSON без запроса");
    expect(screen.getByDisplayValue(example().goal)).toBeTruthy();
    expect(stream).toHaveBeenCalledTimes(1);
  });
  it("carries a selected decision into a revision and can restore the prior version", async () => {
    const stream = open(async () =>
      JSON.stringify({
        ...example(),
        goal: "Версия после правки",
        options: [],
      }),
    );
    click("Пример без запросов");
    fireEvent.click(screen.getAllByRole("radio")[1]);
    click(/Пересобрать/);
    await screen.findByDisplayValue("Версия после правки");
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect((screen.getByRole("radio") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("radio", { name: /Локальный шлюз/ })).toBeTruthy();
    click("Вернуть предыдущую");
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(stream).toHaveBeenCalledTimes(1);
  });
  it("keeps the existing decision when a revision silently replaces the chosen option", async () => {
    const source = example();
    const wrong = {
      ...source,
      goal: "Неожиданный проект",
      options: [source.options[0]],
    };
    const stream = open(async () => JSON.stringify(wrong));
    click("Пример без запросов");
    fireEvent.click(screen.getAllByRole("radio")[1]);
    click(/Пересобрать/);
    await screen.findByText(/Модель вернула другой выбор/);
    expect(screen.getByDisplayValue(source.goal)).toBeTruthy();
    expect((screen.getAllByRole("radio")[1] as HTMLInputElement).checked).toBe(
      true,
    );
    click("Проверить JSON без запроса");
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    fill(
      "Исправить ответ модели",
      JSON.stringify({ ...source, goal: "Проверенный проект", options: [] }),
    );
    click("Проверить JSON без запроса");
    expect(screen.getByDisplayValue("Проверенный проект")).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: /Локальный шлюз/ })).toBeTruthy();
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it("never revives the previous judge's verdict after changing models or restoring a prior plan", async () => {
    const stream = open(async () => "A");
    click("Пример без запросов");
    click("Критик");
    await screen.findByText("Убрать");
    click("Сравнить в BVC");
    await screen.findByText("Выбрать победителя");
    click("1. Задача");
    click("Пример без запросов");
    click("Закрыть план");
    switchChatModel();
    click("BVC · Планирование");
    click("Вернуть предыдущую");
    expect(screen.getByText("Вторая модель")).toBeTruthy();
    expect(screen.queryByText("Выбрать победителя")).toBeNull();
    expect(screen.getByText("Claude 3.5 Sonnet")).toBeTruthy();
    click("Сравнить в BVC");
    await screen.findByText("Выбрать победителя");
    expect(stream).toHaveBeenCalledTimes(3);
  });

  it("drops the last verdict even if a replacement vote fails or is stopped", async () => {
    let count = 0;
    let finish!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      finish = resolve;
    });
    open(async () => {
      count++;
      if (count === 2) throw new Error("offline");
      if (count === 4) return pending;
      return "A";
    });
    click("Пример без запросов");
    click("Сравнить в BVC");
    await screen.findByText("Выбрать победителя");
    click("Сравнить в BVC");
    await screen.findByText(/Модель не завершила запрос/);
    expect(screen.queryByText("Выбрать победителя")).toBeNull();
    click("Сравнить в BVC");
    await screen.findByText("Выбрать победителя");
    click("Сравнить в BVC");
    await screen.findByText(/Сравнение 1 из/);
    click("Остановить");
    await act(async () => {
      finish("A");
      await pending;
    });
    expect(screen.queryByText("Выбрать победителя")).toBeNull();
    expect(count).toBe(4);
  });

  it("invalidates old reviews and voting on a change to the map", async () => {
    const stream = open(async () => "A");
    click("Пример без запросов");
    click("Критик");
    await screen.findByText("Убрать");
    click("Сравнить в BVC");
    await screen.findByText("Выбрать победителя");
    fill("Цель", "Новая цель");
    expect(screen.queryByText("Убрать")).toBeNull();
    expect(screen.queryByText("Выбрать победителя")).toBeNull();
    expect(stream).toHaveBeenCalledTimes(2);
  });
});
