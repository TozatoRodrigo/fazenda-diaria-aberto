import { afterEach, expect, test, vi } from "vitest";
import { refusalOf } from "./api.js";
import { open, reply, serve } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

test.each([
  [409, "NAME_TAKEN"],
  [422, "INVALID_DESTINATION"],
  [422, "FUTURE_DAY"],
  [422, "BEFORE_OPENING"],
  [422, "DUPLICATE_SUSPECTED"],
] as const)("Lote 1 • só reconhece %i com o código %s", async (status, code) => {
  serve(reply(status, { code }), reply(status === 409 ? 422 : 409, { code }));
  const { farm } = open();
  const send = () => farm.post("/api/entries", {}, (x): x is string => typeof x === "string");
  expect(await send().catch(refusalOf)).toBe(code);
  expect(await send().catch(refusalOf)).toBe(status === 409 ? "REFUSED" : "KEY_CONFLICT");
});
