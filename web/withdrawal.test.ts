import { afterEach, expect, test, vi } from "vitest";
import { refusalOf } from "./api.js";
import { id, open, reply, serve } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const removed = { code: "RECORD_WITHDRAWN" };
const note = { occurredAt: "2026-06-08T20:00:00.000Z", text: "Pasto da baixada" };

test("F03-CA8 • somente 410 com o código próprio na resposta do envio da nota", async () => {
  serve(
    reply(410, removed),
    reply(410, {}),
    reply(410, { code: "NOT_FOUND" }),
    reply(410, { ...removed, id: id(12) }),
    new Response("...", { status: 410 }),
    reply(422, removed),
    reply(409, removed),
    reply(404, removed),
    reply(503, removed),
    reply(410, removed),
  );
  const { farm } = open();
  const send = () => farm.save(id(2), note).catch(refusalOf);
  expect(await send()).toBe("RECORD_WITHDRAWN");
  for (let i = 0; i < 4; i++) expect(await send()).toBe("NO_ANSWER");
  for (const code of ["REFUSED", "KEY_CONFLICT", "NOT_FOUND", "UNAVAILABLE"])
    expect(await send()).toBe(code);
  expect(
    await farm.post("/api/entries", {}, (x): x is string => typeof x === "string").catch(refusalOf),
  ).toBe("NO_ANSWER");
});

test("F03-CA8 • resposta recebida após a saída não autoriza retirar", async () => {
  serve(reply(410, removed));
  const { farm, scope } = open();
  const answer = farm.save(id(1), note).catch(refusalOf);
  scope.abort();
  expect(await answer).toBe("NO_ANSWER");
});
