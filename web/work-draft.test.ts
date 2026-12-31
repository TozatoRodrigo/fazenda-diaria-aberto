import { expect, test, vi } from "vitest";
import type { Work } from "./cipher.js";
import type { SaveProblem } from "./queue.js";
import type { WorkName } from "./route.js";
import { id } from "./testing.js";
import { createWorkDrafts, pendingOf } from "./work-draft.js";

const milking = (quantity: string): Omit<Work, "occurredAt"> => ({
  day: "2026-06-08",
  operation: {
    kind: "milk_production",
    lotId: id(70),
    quantity,
    unit: "litre",
    measurement: { mode: "day" },
  },
  place: "Tanque 1",
});

/** Fila de mentira: responde na ordem dada e guarda o que recebeu. */
function start(...answers: (SaveProblem | null | Promise<null>)[]) {
  const kept: (Work & { key: string })[] = [];
  const drafts = createWorkDrafts({
    record: async (key, work) => {
      kept.push({ key, ...work });
      return (await answers.shift()) ?? null;
    },
  });
  return { drafts, kept, milk: drafts.of("milk") };
}

test("F05 CA4 • sem espaço os campos ficam, e tentar de novo repete chave e hora", async () => {
  const { milk, kept } = start("NO_SPACE", null);
  milk.write({ quantity: "520" });
  await milk.save(milking("520"));
  expect(milk.read()).toMatchObject({ fields: { quantity: "520" }, problem: "NO_SPACE" });
  await Promise.all([milk.save(milking("520")), milk.save(milking("520"))]);
  const [first, second] = kept;
  expect(kept).toHaveLength(2);
  expect(second).toEqual(first);
  expect(milk.read()).toEqual({
    stage: "saved",
    key: first?.key,
    work: { ...milking("520"), occurredAt: first?.occurredAt },
  });
});

test("F05 CA2 • dois toques em Salvar guardam uma vez, e o campo não muda no caminho", async () => {
  const { milk, kept } = start();
  milk.write({ quantity: "520" });
  const first = milk.save(milking("520"));
  milk.write({ quantity: "5200" });
  await Promise.all([first, milk.save(milking("5200"))]);
  expect(kept.map(({ operation }) => operation)).toEqual([milking("520").operation]);
});

test("F05 CA1 • repetir começa em branco, com outra chave e a hora do fato novo", async () => {
  vi.useFakeTimers({ now: new Date("2026-06-08T11:00:00Z") });
  try {
    const { milk, kept } = start();
    milk.write({ quantity: "520" });
    await milk.save(milking("520"));
    milk.clear();
    expect(milk.read()).toEqual({ stage: "writing", fields: {}, intent: null, problem: null });
    vi.advanceTimersByTime(3_600_000);
    milk.write({ quantity: "12,5" });
    await milk.save(milking("12.5"));
    expect(kept.map(({ occurredAt }) => occurredAt)).toEqual([
      "2026-06-08T11:00:00.000Z",
      "2026-06-08T12:00:00.000Z",
    ]);
    expect(kept[1]?.key).not.toBe(kept[0]?.key);
  } finally {
    vi.useRealTimers();
  }
});

test("F05 • apagar todos os campos encerra a tentativa que falhou", async () => {
  const { milk } = start("NO_SPACE");
  milk.write({ quantity: "520", shift: "" });
  await milk.save(milking("520"));
  milk.write({ quantity: "" });
  expect(milk.read()).toMatchObject({ intent: null, problem: null });
});

test("F05 • o que a tela só sugere não conta como algo por salvar", () => {
  const { drafts, milk } = start();
  const suggestion = { day: "2026-06-08", mode: "day" };
  milk.write({ quantity: "520" }, suggestion);
  expect(milk.read()).toMatchObject({ fields: { quantity: "520" }, suggested: suggestion });
  expect(pendingOf(drafts.read())).toBe("milk");
  milk.write({ quantity: "" }, suggestion);
  expect(milk.read()).toMatchObject({ fields: { quantity: "" }, intent: null });
  expect(pendingOf(drafts.read())).toBe(null);

  // Escolher outra coisa conta. Voltar ao que estava sugerido deixa de contar.
  milk.write({ mode: "shift" }, suggestion);
  milk.write({ day: "2026-06-07" }, suggestion);
  expect(pendingOf(drafts.read())).toBe("milk");
  milk.write({ mode: "day" }, suggestion);
  milk.write({ day: "2026-06-08" }, suggestion);
  expect(pendingOf(drafts.read())).toBe(null);
});

test("F05 CA8 • o rascunho aberto depois da meia-noite continua no dia em que começou", async () => {
  const { milk } = start("NO_SPACE");
  milk.write({ quantity: "520" }, { day: "2026-06-08" });
  milk.write({ quantity: "521" }, { day: "2026-06-09" });
  await milk.save(milking("521"));
  expect(milk.read()).toMatchObject({
    fields: { quantity: "521" },
    suggested: { day: "2026-06-08" },
    problem: "NO_SPACE",
  });
  // Em branco não há mais o que manter: vale o que a tela sugere agora.
  milk.write({ quantity: "" }, { day: "2026-06-09" });
  milk.write({ quantity: "7" }, { day: "2026-06-09" });
  expect(milk.read()).toMatchObject({ suggested: { day: "2026-06-09" } });
});

test("F05 CA5 • na troca de pessoa somem os campos de todos os formulários, abertos ou não", async () => {
  let release = (_: null) => {};
  const { drafts, milk } = start(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const cattle = drafts.of("cattle" as WorkName);
  cattle.write({ quantity: "12" });
  milk.write({ quantity: "520" });
  expect(pendingOf(drafts.read())).toBe("cattle");
  const late = milk.save(milking("520"));
  drafts.clear();
  expect(pendingOf(drafts.read())).toBe(null);
  milk.write({ quantity: "7" });
  release(null);
  await late;
  // A gravação de quem saiu termina e não mexe nos campos de quem entrou.
  expect(milk.read()).toMatchObject({ stage: "writing", fields: { quantity: "7" }, intent: null });
  expect(cattle.read()).toMatchObject({ fields: {} });
});

test("F05 • o que está salvo ou em branco não segura quem fecha a aba", async () => {
  const { drafts, milk } = start();
  milk.write({ quantity: " " });
  expect(pendingOf(drafts.read())).toBe(null);
  milk.write({ quantity: "520" });
  expect(pendingOf(drafts.read())).toBe("milk");
  await milk.save(milking("520"));
  expect(pendingOf(drafts.read())).toBe(null);
});
