import { afterEach, expect, test, vi } from "vitest";
import { currentSession, problemOf } from "./api.js";
import { spanOf } from "./session.js";
import { id, note, open, reply, serve, served, session } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

test("CA11 • o prazo vem do servidor, sem usar a hora do aparelho", async () => {
  serve(reply(200, served));
  expect(spanOf(await currentSession())).toBe(15 * 60_000 - 1000);
});

test("M2 • resposta fora do contrato não vale como resposta", async () => {
  const page = { items: [note(1)], nextCursor: null, total: 1 };
  const wrong = [
    { ...page, total: 0 },
    { ...page, nextCursor: 20 },
    { ...page, items: [{ ...note(1), receivedAt: "ontem" }] },
    { ...page, items: [{ ...note(1), author: { alias: "Lia" } }] },
    null,
  ];
  for (const body of wrong) {
    serve(reply(200, body));
    const { farm, told } = open();
    await expect(farm.search(20)).rejects.toThrow("NO_ANSWER");
    expect(told).toEqual(["NO_ANSWER"]);
  }
  serve(new Response("<html>", { status: 200 }), Response.json(page), reply(200, note(2)));
  const { farm } = open();
  await expect(farm.search(20)).rejects.toThrow("NO_ANSWER");
  await expect(farm.search(20)).rejects.toThrow("NO_ANSWER");
  await expect(farm.read(id(101))).rejects.toThrow("NO_ANSWER");
});

test("CA6 • 408, 500 e queda da conexão não confirmam nem negam", async () => {
  const text = { text: "Nota", occurredAt: "2026-06-08T19:35:00Z" };
  serve(reply(408, { error: "Request Timeout" }), reply(500, { code: "INTERNAL_ERROR" }));
  const { farm } = open();
  for (let attempt = 0; attempt < 3; attempt += 1)
    expect(await farm.save(id(1), text).catch(problemOf)).toBe("NO_ANSWER");
});

test("CA7 • a saída vai sem corpo e sem Content-Type, e 401 também é saída", async () => {
  const calls = serve(reply(200, { signedOut: true }), reply(401, { code: "UNAUTHENTICATED" }));
  const { farm } = open();
  await farm.leave();
  await farm.leave();
  expect(calls[0]).toMatchObject({ path: "/api/session/logout", init: { method: "POST" } });
  expect(calls[0]?.init.headers).toEqual({ "X-CSRF-Token": session.csrf });
  expect(calls[0]?.init).not.toHaveProperty("body");
  await expect(farm.leave()).rejects.toThrow("NO_ANSWER");
});

test("CA11 • resposta que chega depois da troca de conta é descartada sem aviso", async () => {
  let release = (_: Response) => {};
  serve(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const { farm, told, scope } = open();
  const late = farm.search(20).then(
    () => "mostrou",
    () => "descartou",
  );
  scope.abort();
  release(reply(200, { items: [note(1)], nextCursor: null, total: 1 }));
  expect(await late).toBe("descartou");
  expect(told).toEqual([]);
});

test("F28-S1 • a resposta do idioma ainda vale depois da saída, sem contar como uso, e a recusa não avisa ninguém", async () => {
  const arrives: ((response: Response) => void)[] = [];
  const late = () => new Promise<Response>((resolve) => arrives.push(resolve));
  serve(late(), late(), late());
  const { farm, told, scope } = open();
  const ends = (one: Promise<unknown>) =>
    one.then(
      () => "guardou",
      () => "descartou",
    );
  const three = [ends(farm.speak("es")), ends(farm.speak("es")), ends(farm.speak("es"))];
  scope.abort();
  arrives[0]?.(reply(200, { language: "es" }));
  arrives[1]?.(reply(401, { code: "UNAUTHENTICATED" }));
  arrives[2]?.(reply(200, { language: "en" }));
  expect(await Promise.all(three)).toEqual(["guardou", "descartou", "descartou"]);
  expect(told).toEqual([]);
  // Depois da saída nenhum pedido novo sai.
  await expect(farm.speak("en")).rejects.toThrow();
  expect(arrives).toHaveLength(3);
});

const tank = { id: id(70), label: "Tanque 1", activity: "milk", unit: "litre" } as const;

test("F05 CA7 • o nome do destino e qualquer outro campo não saem no pedido", async () => {
  const receipt = { id: id(80), version: 1, receivedAt: "2026-06-08T19:42:00.000Z" };
  const calls = serve(reply(201, receipt));
  const { farm, told } = open();
  const entry = {
    occurredAt: "2026-06-08T19:35:00.000Z",
    day: "2026-06-08",
    operation: {
      kind: "milk_production",
      lotId: tank.id,
      quantity: "520",
      unit: "litre",
      measurement: { mode: "day" },
    },
  } as const;
  const kept = { ...entry, place: tank.label, author: "Lia" };
  expect(await farm.record(id(50), kept)).toEqual(receipt);
  expect(calls[0]).toMatchObject({
    path: "/api/entries",
    init: { headers: { "Idempotency-Key": id(50), "X-CSRF-Token": session.csrf } },
  });
  expect(JSON.parse(String(calls[0]?.init.body))).toEqual(entry);
  // O envio é automático e não prolonga o acesso de quem deixou a tela parada.
  expect(told).toEqual([]);
});

test("F05 • a lista de destinos junta as páginas e guarda só quatro campos", async () => {
  const other = { ...tank, id: id(71), label: "Tanque 2" };
  const calls = serve(
    reply(200, { destinations: [{ ...tank, balance: "40" }], nextCursor: "continua" }),
    reply(200, { destinations: [other], nextCursor: null }),
  );
  const { farm, told } = open();
  expect(await farm.places()).toEqual([tank, other]);
  expect(calls.map(({ init }) => JSON.parse(String(init.body)))).toEqual([
    { limit: 50 },
    { limit: 50, cursor: "continua" },
  ]);
  expect(told).toEqual([]);
});

test("F05 • a continuação que se repete derruba a lista, sem pedir para sempre", async () => {
  const page = (nextCursor: string) => reply(200, { destinations: [tank], nextCursor });
  // Duas vezes a mesma, e duas que se revezam. A resposta que sobra não pode ser pedida.
  for (const turns of [
    ["continua", "continua"],
    ["primeira", "segunda", "primeira"],
  ]) {
    const calls = serve(...turns.map(page), reply(200, { destinations: [tank], nextCursor: null }));
    await expect(open().farm.places()).rejects.toThrow("A lista de destinos não termina.");
    expect(calls).toHaveLength(turns.length);
  }
});

test("F05 • uma página que falha derruba a lista inteira", async () => {
  const first = { destinations: [tank], nextCursor: "continua" };
  const wrong = [
    reply(503, { code: "UNAVAILABLE" }),
    reply(200, { destinations: [{ ...tank, id: "1" }], nextCursor: null }),
    reply(200, { destinations: [{ ...tank, label: " " }], nextCursor: null }),
    reply(200, { destinations: [{ ...tank, unit: "saco" }], nextCursor: null }),
    reply(200, { destinations: [tank] }),
  ];
  for (const answer of wrong) {
    serve(reply(200, first), answer);
    await expect(open().farm.places()).rejects.toThrow();
  }
});
