import { expect, test, vi } from "vitest";
import type { NoteText } from "./cipher.js";
import { createDraft } from "./draft.js";
import type { SaveProblem } from "./queue.js";

type Kept = NoteText & { key: string };

/** Fila de mentira: responde na ordem dada e guarda o que recebeu. */
function write(text: string, ...answers: (SaveProblem | null | Promise<null>)[]) {
  const kept: Kept[] = [];
  const draft = createDraft({
    save: async (key, note) => {
      kept.push({ key, ...note });
      return (await answers.shift()) ?? null;
    },
  });
  draft.write(text);
  return { draft, kept };
}

test("F01 CA4 • a nova tentativa repete chave, hora e texto até o aparelho guardar", async () => {
  const { draft, kept } = write("A porteira caiu.", "NO_SPACE", "NOT_KEPT", null);
  await draft.save();
  expect(draft.read()).toMatchObject({ text: "A porteira caiu.", problem: "NO_SPACE" });
  await draft.save();
  expect(draft.read()).toMatchObject({ text: "A porteira caiu.", problem: "NOT_KEPT" });
  await draft.save();
  const [first, second, third] = kept;
  expect(draft.read()).toEqual({
    stage: "saved",
    text: "",
    key: first?.key,
    occurredAt: first?.occurredAt,
  });
  expect(first?.key).toBeTruthy();
  expect(second).toEqual(first);
  expect(third).toEqual(first);
});

test("M2 • dois toques em Salvar guardam uma vez, e o texto não muda no caminho", async () => {
  const { draft, kept } = write("Uma vez.");
  const first = draft.save();
  draft.write("Outra coisa.");
  await Promise.all([first, draft.save()]);
  expect(kept.map(({ text }) => text)).toEqual(["Uma vez."]);
});

test("F01 CA9 • texto corrigido depois da falha segue com a chave da mesma tentativa", async () => {
  const { draft, kept } = write("Primeiro texto.", "NO_SPACE", null);
  await draft.save();
  draft.write("Segundo texto.");
  expect(draft.read()).toMatchObject({ problem: "NO_SPACE" });
  await draft.save();
  expect(kept.map(({ text }) => text)).toEqual(["Primeiro texto.", "Segundo texto."]);
  expect(kept[1]?.key).toBe(kept[0]?.key);
});

test("F00-B11 • apagar tudo encerra a tentativa, e o fato novo leva a própria hora", async () => {
  vi.useFakeTimers({ now: new Date("2026-06-08T11:00:00Z") });
  try {
    const { draft, kept } = write("A porteira caiu.", "NO_SPACE", "NO_SPACE", null);
    await draft.save();
    draft.write("A porteira caiu de novo.");
    vi.advanceTimersByTime(60_000);
    await draft.save();
    draft.write("");
    expect(draft.read()).toMatchObject({ intent: null, problem: null });
    vi.advanceTimersByTime(3 * 3_600_000);
    draft.write("O bezerro nasceu.");
    await draft.save();
    const [first, second, third] = kept;
    expect(second).toMatchObject({ key: first?.key, occurredAt: "2026-06-08T11:00:00.000Z" });
    expect(third?.occurredAt).toBe("2026-06-08T14:01:00.000Z");
    expect(third?.key).not.toBe(first?.key);
  } finally {
    vi.useRealTimers();
  }
});

test("CA4 • texto em branco, longo demais ou com símbolo recusado não sai da tela", async () => {
  const { draft, kept } = write(" \n ");
  await draft.save();
  expect(draft.read()).toMatchObject({ text: " \n ", problem: "BLANK" });
  draft.write("a".repeat(8001));
  expect(draft.read()).toMatchObject({ problem: null });
  await draft.save();
  expect(draft.read()).toMatchObject({ problem: "TOO_LONG" });
  draft.write("Porteira\u0000");
  await draft.save();
  expect(draft.read()).toMatchObject({ problem: "SYMBOL" });
  expect(kept).toEqual([]);
});

test("M3 • gravação que termina depois da troca de conta não mexe no rascunho novo", async () => {
  let release = (_: null) => {};
  const { draft } = write(
    "Texto de Lia.",
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const late = draft.save();
  draft.clear();
  draft.write("Texto de Beto.");
  release(null);
  await late;
  expect(draft.read()).toMatchObject({ stage: "writing", text: "Texto de Beto.", intent: null });
});
