import { afterEach, expect, test, vi } from "vitest";
import type { Note } from "./api.js";
import {
  type CorrectionReason,
  corrections,
  correctionsOf,
  createCorrections,
  createOpenNote,
  isConflict,
  nameReason,
  type Revision,
  readHistory,
  withdrawNote,
  wrongIn,
} from "./note-api.js";
import { id, note, open, reply, serve, session } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const blue = note(1, "Consertar a porteira azul");
const green: Note = { ...blue, version: 2, text: "Consertar a porteira verde" };
const receipt = { id: blue.id, version: 2, receivedAt: "2026-06-08T20:10:00.000Z" };
const original: Revision = {
  version: 1,
  actor: session.person,
  changedAt: blue.receivedAt,
  reason: null,
  text: blue.text,
};
const correction: Revision = {
  version: 2,
  actor: { id: id(3), alias: "Gestão" },
  changedAt: receipt.receivedAt,
  reason: "wrong_text",
  text: green.text,
};
const detail = { note: green, history: [correction, original], nextCursor: null };

const bodyOf = (call: { init: RequestInit } | undefined) => JSON.parse(String(call?.init.body));
const keyOf = (call: { init: RequestInit } | undefined) =>
  (call?.init.headers as Record<string, string> | undefined)?.["Idempotency-Key"];

/** Resposta que só chega quando o teste manda. */
function later() {
  let arrive = (_answer: Response) => {};
  const answer = new Promise<Response>((resolve) => {
    arrive = resolve;
  });
  return { answer, arrive: (response: Response) => arrive(response) };
}

test("F03-CA1 • o histórico vem na ordem do servidor, e a parte seguinte leva a continuação", async () => {
  const calls = serve(
    reply(200, { ...detail, history: [correction], nextCursor: "c1" }),
    reply(200, { ...detail, history: [original] }),
  );
  const { farm } = open();
  const first = await readHistory(farm, blue.id, 20);
  expect(first).toEqual({ note: green, items: [{ ...correction, id: "2" }], nextCursor: "c1" });
  const last = await readHistory(farm, blue.id, 20, "c1");
  expect(last).toMatchObject({ items: [{ ...original, id: "1" }], nextCursor: null });
  expect(calls.map(({ path }) => path)).toEqual(Array(2).fill(`/api/notes/${blue.id}/history`));
  expect(calls.map(bodyOf)).toEqual([{ limit: 20 }, { limit: 20, cursor: "c1" }]);
});

test("F03-CA3 • histórico fora do contrato é falha, e nunca uma anotação sem correção", async () => {
  const { actor: _actor, ...nobody } = original;
  const wrong = [
    { ...detail, history: "?" },
    { ...detail, history: undefined },
    { ...detail, history: [nobody] },
    { ...detail, history: [{ ...correction, reason: "inventado" }] },
    { ...detail, history: [{ ...correction, reason: "toString" }] },
    { ...detail, history: [{ ...original, version: 0 }] },
    { ...detail, history: [{ ...original, changedAt: "ontem" }] },
    { ...detail, history: [{ ...original, text: 80 }] },
    { ...detail, nextCursor: undefined },
    // A resposta de outra anotação não serve para esta.
    { ...detail, note: note(2) },
  ];
  serve(...wrong.map((body) => reply(200, body)));
  const { farm } = open();
  for (const body of wrong)
    await expect(readHistory(farm, blue.id, 20), JSON.stringify(body)).rejects.toMatchObject({
      problem: "NO_ANSWER",
    });
});

test("F03-CA2 • a correção não oferece privacidade, e todo motivo tem nome", () => {
  expect(corrections).toHaveLength(10);
  expect(new Set(corrections).size).toBe(10);
  expect(corrections).not.toContain("privacy");
  for (const reason of corrections) expect(nameReason(reason)).toMatch(/^\p{Lu}/u);
  expect(nameReason("wrong_text")).toBe("Texto incorreto");
});

test("F03-CA2 • sem texto, comprido demais, igual ao atual ou sem motivo falta algo para salvar", () => {
  const wrong = (text: string, reason: CorrectionReason | "") =>
    wrongIn({ note: blue, text, reason });
  expect(wrong(green.text, "wrong_text")).toBeNull();
  expect(wrong(" \n ", "")).toEqual({ text: "BLANK", reason: true });
  expect(wrong(green.text, "")).toEqual({ reason: true });
  expect(wrong("a".repeat(8001), "other")).toEqual({ text: "TOO_LONG" });
  expect(wrong(blue.text, "wrong_text")).toEqual({ text: "UNCHANGED" });
  expect(wrong(blue.text, "")).toEqual({ text: "UNCHANGED", reason: true });
  // Um espaço a mais já é outro texto. A tela não decide o que conta como mudança.
  expect(wrong(`${blue.text} `, "wrong_text")).toBeNull();
});

test("F03-CA2 • duas chamadas juntas enviam uma correção, com a versão lida, o texto e o motivo", async () => {
  const calls = serve(reply(200, receipt));
  const drafts = createCorrections(open().farm);
  drafts.start(blue);
  drafts.write(blue.id, { text: green.text });
  // Sem motivo, nem chega a pedir.
  expect(await drafts.save(blue.id)).toBeNull();
  expect(calls).toEqual([]);
  drafts.write(blue.id, { reason: "wrong_text" });
  const saving = drafts.save(blue.id);
  // Enquanto envia, nada muda o que já foi.
  drafts.write(blue.id, { text: "Outro texto" });
  drafts.follow(green);
  expect(drafts.read().get(blue.id)).toMatchObject({ busy: true, text: green.text, note: blue });
  expect(await Promise.all([saving, drafts.save(blue.id)])).toEqual([green, null]);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.path).toBe(`/api/notes/${blue.id}/corrections`);
  expect(bodyOf(calls[0])).toEqual({
    expectedVersion: 1,
    text: green.text,
    reason: "wrong_text",
  });
  expect(keyOf(calls[0])).toMatch(/\S{16,}/);
  expect(drafts.read().size).toBe(0);
});

test("F03-CA2 e CA3 • resposta perdida guarda o rascunho e repete a mesma chave", async () => {
  const calls = serve(
    Promise.reject(new TypeError("sem conexão")),
    reply(503, { code: "UNAVAILABLE" }),
    // O recibo de outra anotação não confirma esta.
    reply(200, { ...receipt, id: id(102) }),
    reply(200, receipt),
  );
  const drafts = createCorrections(open().farm);
  drafts.start(blue);
  drafts.write(blue.id, { text: green.text, reason: "wrong_text" });
  for (const refusal of ["NO_ANSWER", "UNAVAILABLE", "NO_ANSWER"]) {
    expect(await drafts.save(blue.id)).toBeNull();
    expect(drafts.read().get(blue.id)).toMatchObject({
      note: blue,
      text: green.text,
      reason: "wrong_text",
      touched: true,
      busy: false,
      refusal,
    });
  }
  // Sair da tela e abrir de novo não troca o que a pessoa digitou.
  drafts.start(blue);
  expect(await drafts.save(blue.id)).toEqual(green);
  expect(new Set(calls.map(keyOf)).size).toBe(1);
  expect(new Set(calls.map(({ init }) => init.body)).size).toBe(1);
});

test("F03-CA2 • depois do conflito, reler mantém o texto e troca a versão e a chave", async () => {
  const calls = serve(
    reply(409, { code: "VERSION_CONFLICT" }),
    reply(200, { ...receipt, version: 3 }),
  );
  const drafts = createCorrections(open().farm);
  drafts.start(blue);
  drafts.write(blue.id, { text: "Consertar a porteira branca", reason: "missing_data" });
  expect(await drafts.save(blue.id)).toBeNull();
  const refused = drafts.read().get(blue.id);
  expect(refused).toMatchObject({ refusal: "VERSION_CONFLICT", note: blue });
  expect(isConflict(refused?.refusal ?? null)).toBe(true);
  expect(isConflict("KEY_CONFLICT")).toBe(true);
  expect(isConflict("NO_ANSWER")).toBe(false);
  drafts.follow(green);
  expect(drafts.read().get(blue.id)).toMatchObject({
    note: green,
    text: "Consertar a porteira branca",
    reason: "missing_data",
    refusal: null,
  });
  expect(await drafts.save(blue.id)).toEqual({
    ...green,
    version: 3,
    text: "Consertar a porteira branca",
  });
  expect(calls.map(bodyOf).map(({ expectedVersion }) => expectedVersion)).toEqual([1, 2]);
  expect(keyOf(calls[0])).not.toBe(keyOf(calls[1]));
});

test("F03-CA3 • sem nada digitado, abrir de novo começa do texto de agora, e cancelar descarta", () => {
  const drafts = createCorrections(open().farm);
  drafts.start(blue);
  drafts.start(green);
  expect(drafts.read().get(blue.id)).toMatchObject({ note: green, text: green.text, reason: "" });
  drafts.write(blue.id, { text: "Outro" });
  drafts.drop(blue.id);
  expect(drafts.read().size).toBe(0);
  drafts.write(blue.id, { text: "Tarde demais" });
  expect(drafts.read().size).toBe(0);
});

test("F03-CA5 • descartada durante o envio, a correção que falhou não volta", async () => {
  const slowly = later();
  serve(slowly.answer);
  const drafts = createCorrections(open().farm);
  drafts.start(blue);
  drafts.write(blue.id, { text: green.text, reason: "wrong_text" });
  const saving = drafts.save(blue.id);
  drafts.drop(blue.id);
  slowly.arrive(reply(404, { code: "NOT_FOUND" }));
  expect(await saving).toBeNull();
  expect(drafts.read().size).toBe(0);
});

test("F03-CA5 • as correções são de uma sessão só", () => {
  const [mine, next] = [open().farm, open().farm];
  correctionsOf(mine).start(blue);
  expect(correctionsOf(mine).read().size).toBe(1);
  expect(correctionsOf(next).read().size).toBe(0);
});

test("F03-CA5 • retirar leva a versão lida e a privacidade, e só aceita o recibo dela", async () => {
  const calls = serve(
    reply(200, receipt),
    reply(200, { ...receipt, id: id(102) }),
    reply(409, { code: "VERSION_CONFLICT" }),
    reply(404, { code: "NOT_FOUND" }),
  );
  const { farm } = open();
  expect(await withdrawNote(farm, blue, id(700))).toEqual(receipt);
  await expect(withdrawNote(farm, blue, id(700))).rejects.toMatchObject({ problem: "NO_ANSWER" });
  await expect(withdrawNote(farm, blue, id(700))).rejects.toMatchObject({
    rule: "VERSION_CONFLICT",
  });
  await expect(withdrawNote(farm, blue, id(700))).rejects.toMatchObject({ problem: "NOT_FOUND" });
  expect(calls[0]?.path).toBe(`/api/notes/${blue.id}/restrict`);
  expect(bodyOf(calls[0])).toEqual({ expectedVersion: 1, reason: "privacy" });
  expect(keyOf(calls[0])).toBe(id(700));
});

test("F03-CA3 • reler sem resposta não tira o texto da tela", async () => {
  serve(reply(200, blue), reply(503, { code: "UNAVAILABLE" }), reply(200, green));
  const reading = createOpenNote(open().farm, blue.id);
  await reading.load();
  expect(await reading.refresh()).toBe("UNAVAILABLE");
  expect(reading.read()).toEqual({ state: "ready", value: blue });
  expect(await reading.refresh()).toBeNull();
  expect(reading.read()).toEqual({ state: "ready", value: green });
});

test("F03-CA5 e CA7 • retirada ou sem acesso, o texto sai na primeira resposta", async () => {
  for (const [status, code] of [
    [404, "NOT_FOUND"],
    [403, "FORBIDDEN"],
  ] as const) {
    serve(reply(200, blue), reply(status, { code }));
    const reading = createOpenNote(open().farm, blue.id);
    await reading.load();
    expect(await reading.refresh()).toBe(code);
    expect(reading.read()).toEqual({ state: "failed", problem: code });
  }
});

test("F03-CA1 e CA5 • a leitura que já vinha a caminho não traz o texto de antes", async () => {
  const [old, older] = [later(), later()];
  serve(reply(200, blue), old.answer, older.answer);
  const reading = createOpenNote(open().farm, blue.id);
  await reading.load();
  const before = reading.refresh();
  reading.put(green);
  old.arrive(reply(200, blue));
  await before;
  expect(reading.read()).toEqual({ state: "ready", value: green });
  // Uma versão mais antiga do que a da tela também não toma o lugar dela.
  reading.put(blue);
  expect(reading.read()).toEqual({ state: "ready", value: green });

  const again = reading.refresh();
  reading.remove();
  older.arrive(reply(200, green));
  await again;
  expect(reading.read()).toEqual({ state: "failed", problem: "NOT_FOUND" });
  reading.put({ ...green, version: 3 });
  expect(reading.read()).toEqual({ state: "failed", problem: "NOT_FOUND" });
});
