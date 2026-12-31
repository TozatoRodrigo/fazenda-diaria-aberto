import { afterEach, expect, test, vi } from "vitest";
import { createNoteList, readFilter } from "./reading.js";
import { note, open, reply, serve } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const page = (orders: number[], total: number, nextCursor: string | null = null) =>
  reply(200, { items: orders.map((order) => note(order)), total, nextCursor });

test("M2 • resposta inválida é descartada e a última lista válida continua", async () => {
  serve(page([2, 1], 2), reply(200, { items: "?" }), page([3, 2, 1], 3));
  const list = createNoteList(open().farm);
  await list.load();
  const valid = list.read();
  await list.load();
  expect(list.read()).toEqual({ ...valid, failed: { what: "refresh", problem: "NO_ANSWER" } });
  await list.load();
  expect(list.read()).toMatchObject({ total: 3, failed: null });
});

test("M3 • perda de permissão tira a lista da tela", async () => {
  serve(page([1], 1), reply(403, { code: "FORBIDDEN" }));
  const list = createNoteList(open().farm);
  await list.load();
  await list.load();
  expect(list.read()).toEqual({ state: "failed", problem: "FORBIDDEN" });
});

test("M2 • mostrar mais junta sem repetir, e a falha guarda o que já havia", async () => {
  const calls = serve(
    page([4, 3], 4, "c1"),
    reply(503, { code: "UNAVAILABLE" }),
    page([3, 2, 1], 4),
  );
  const list = createNoteList(open().farm);
  await list.load();
  const older = list.loadMore();
  expect(list.read()).toMatchObject({ busy: "more" });
  await older;
  expect(list.read()).toMatchObject({ next: "c1", busy: null, failed: { what: "more" } });
  await Promise.all([list.loadMore(), list.loadMore()]);
  const now = list.read();
  expect(now.state === "ready" && now.notes).toEqual([4, 3, 2, 1].map((order) => note(order)));
  await list.loadMore();
  expect(calls.map(({ init }) => init.body)).toEqual([
    '{"limit":20}',
    '{"limit":20,"cursor":"c1"}',
    '{"limit":20,"cursor":"c1"}',
  ]);
});

const bodies = (calls: ReturnType<typeof serve>) =>
  calls.map(({ init }) => JSON.parse(String(init.body)));
const gate = { word: "porteira", day: "2026-06-08" };

/** Resposta que só chega quando o teste manda. */
function later() {
  let arrive = (_answer: Response) => {};
  const answer = new Promise<Response>((resolve) => {
    arrive = resolve;
  });
  return { answer, arrive: (response: Response) => arrive(response) };
}

test("F02-CA4 • a busca vem de 50 em 50, e a parte seguinte leva o mesmo filtro", async () => {
  const calls = serve(page([1], 1), page([3, 2], 3, "c1"), page([2, 1], 3));
  const list = createNoteList(open().farm);
  await list.load();
  await Promise.all([list.search(gate), list.search({ ...gate })]);
  expect(list.read()).toMatchObject({ filter: gate, total: 3, next: "c1" });
  await Promise.all([list.loadMore(), list.loadMore()]);
  expect(list.read()).toMatchObject({ filter: gate, notes: [3, 2, 1].map((order) => note(order)) });
  expect(bodies(calls)).toEqual([
    { limit: 20 },
    { limit: 50, ...gate },
    { limit: 50, cursor: "c1", ...gate },
  ]);
});

test("F02-CA4 • só a última busca vale, mesmo quando a anterior responde depois", async () => {
  const late = later();
  serve(page([1], 1), late.answer, page([2], 1));
  const list = createNoteList(open().farm);
  await list.load();
  const first = list.search({ word: "cerca" });
  await list.search(gate);
  const last = list.read();
  late.arrive(page([9], 1));
  await first;
  expect(list.read()).toBe(last);
  expect(last).toMatchObject({ filter: gate, notes: [note(2)], busy: null });
});

test("F02-CA4 • a busca que falha guarda a lista e o filtro dela, e repete o que foi pedido", async () => {
  const old = later();
  const calls = serve(
    page([1], 2, "c1"),
    old.answer,
    reply(503, { code: "UNAVAILABLE" }),
    page([2], 1),
  );
  const list = createNoteList(open().farm);
  await list.load();
  const valid = list.read();
  // A parte seguinte estava a caminho. A busca tomou o lugar dela e falhou.
  const more = list.loadMore();
  await list.search(gate);
  old.arrive(page([5], 2));
  await more;
  expect(list.read()).toEqual({ ...valid, failed: { what: "search", problem: "UNAVAILABLE" } });
  await list.searchAgain();
  expect(list.read()).toMatchObject({ filter: gate, notes: [note(2)], failed: null });
  expect(bodies(calls).slice(2)).toEqual([
    { limit: 50, ...gate },
    { limit: 50, ...gate },
  ]);
});

test("F02-CA4 e CA8 • a palavra vai até 100 caracteres, e a data precisa existir", () => {
  const goat = "🐐";
  expect(readFilter(`  ${goat.repeat(100)} `, "")).toEqual({ word: goat.repeat(100) });
  expect(readFilter(goat.repeat(101), "")).toEqual({ wrong: { word: "TOO_LONG" } });
  expect(readFilter("porteira\ud800", "")).toEqual({ wrong: { word: "SYMBOL" } });
  expect(readFilter(" \t ", "")).toEqual({});
  expect(readFilter(" porteira ", "2026-06-08")).toEqual(gate);
  // O campo diz “impossible” quando o dia não existe. O ano 26 é o começo de 2026.
  for (const day of ["impossible", "2026-06-31", "0026-06-08"])
    expect(readFilter("porteira", day)).toEqual({ wrong: { day: "IMPOSSIBLE" } });
});

const fixed = { ...note(2, "Consertar a porteira verde"), version: 2 };
const answer = (notes: object[], total: number, nextCursor: string | null = null) =>
  reply(200, { items: notes, total, nextCursor });

test("F03-CA1 • a anotação corrigida muda na lista na hora, sem outro pedido", async () => {
  const calls = serve(page([2, 1], 2));
  const list = createNoteList(open().farm);
  await list.load();
  const before = list.read();
  // A leitura com a mesma versão não mexe na lista. Com uma mais nova, sim.
  list.follow(note(2));
  list.follow({ ...note(9), version: 5 });
  expect(list.read()).toBe(before);
  list.follow(fixed);
  expect(list.read()).toEqual({ ...before, notes: [fixed, note(1)] });
  list.corrected({ ...fixed, version: 3 });
  expect(list.read()).toMatchObject({ notes: [{ version: 3 }, note(1)], total: 2 });
  expect(calls).toHaveLength(1);
});

test("F03-CA1 • com uma palavra na busca, corrigir refaz a busca", async () => {
  const calls = serve(page([2], 1), page([], 0));
  const list = createNoteList(open().farm);
  await list.search({ word: "azul" });
  list.corrected(fixed);
  await vi.waitFor(() => expect(list.read()).toMatchObject({ busy: null, notes: [], total: 0 }));
  expect(bodies(calls)).toEqual(Array(2).fill({ limit: 50, word: "azul" }));
});

test("F03-CA1 • o pedido que já tinha saído se repete, e o texto de antes não volta", async () => {
  const [old, more] = [later(), later()];
  const calls = serve(
    page([2], 2, "c1"),
    old.answer,
    answer([fixed], 2, "c1"),
    more.answer,
    page([1], 2),
  );
  const list = createNoteList(open().farm);
  await list.load();
  const refreshing = list.load();
  list.corrected(fixed);
  old.arrive(page([2], 2, "c1"));
  await refreshing;
  await vi.waitFor(() => expect(list.read()).toMatchObject({ busy: null, notes: [fixed] }));

  const loading = list.loadMore();
  list.corrected({ ...fixed, version: 3 });
  more.arrive(page([2, 1], 2));
  await loading;
  await vi.waitFor(() =>
    expect(list.read()).toMatchObject({ busy: null, notes: [{ version: 3 }, note(1)] }),
  );
  expect(bodies(calls).slice(3)).toEqual(Array(2).fill({ limit: 20, cursor: "c1" }));
});

test("F03-CA5 • a anotação retirada sai na hora e não volta em uma resposta atrasada", async () => {
  const late = later();
  serve(page([2, 1], 2), late.answer);
  const list = createNoteList(open().farm);
  await list.load();
  const refreshing = list.load();
  list.removed(note(2).id);
  expect(list.read()).toMatchObject({ notes: [note(1)], total: 1 });
  late.arrive(page([2, 1], 2));
  await refreshing;
  expect(list.read()).toMatchObject({ busy: null, notes: [note(1)], total: 1 });
  const now = list.read();
  list.removed(note(2).id);
  list.removed(note(9).id);
  expect(list.read()).toBe(now);
});

test("F03-CA5 • retirada a única à vista, a lista busca as outras em vez de parecer vazia", async () => {
  const calls = serve(page([2], 2, "c1"), page([1], 1));
  const list = createNoteList(open().farm);
  await list.load();
  list.removed(note(2).id);
  await vi.waitFor(() => expect(list.read()).toMatchObject({ busy: null, notes: [note(1)] }));
  expect(bodies(calls)).toEqual([{ limit: 20 }, { limit: 20 }]);
});
