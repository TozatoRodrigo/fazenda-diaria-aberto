import { expect, test } from "vitest";
import { canonical } from "./commands.js";
import { cursorFor } from "./cursor.js";
import { farmDay } from "./farm-day.js";
import type { Sign } from "./secrets.js";
import type { Access } from "./sessions.js";
import { rejectInvalidText } from "./validation.js";

const sign: Sign = (purpose, ...parts) => Buffer.from(JSON.stringify([purpose, ...parts]));
const reader = (id: string) => ({ session: { person: { id } } }) as Access;

test("o cursor só serve à mesma consulta, pessoa e filtros", () => {
  const page = cursorFor(sign, reader("lia"), "lots", "beef", "");
  const cursor = page.write("2026-06-08T10:00:00.001Z", "7");
  expect(page.read(cursor)).toEqual(["2026-06-08T10:00:00.001Z", "7"]);
  expect(page.read(undefined)).toEqual([]);
  for (const other of [
    cursorFor(sign, reader("beto"), "lots", "beef", ""),
    cursorFor(sign, reader("lia"), "quotes", "beef", ""),
    cursorFor(sign, reader("lia"), "lots", "", "beef"),
    cursorFor(sign, reader("lia"), "lots"),
  ]) {
    expect(() => other.read(cursor)).toThrow("INVALID_INPUT");
  }
  expect(() => page.read(`x${cursor}`)).toThrow("INVALID_INPUT");
});

test("a ordem dos campos não muda a intenção, e o conteúdo muda", () => {
  const first = canonical({ a: 1, b: { c: [1, 2], d: null } });
  expect(canonical({ b: { d: null, c: [1, 2] }, a: 1 })).toBe(first);
  expect(canonical({ a: 1, b: { c: [2, 1], d: null } })).not.toBe(first);
  expect(canonical({ a: "1", b: { c: [1, 2], d: null } })).not.toBe(first);
});

test("texto que o banco não guarda é recusado em qualquer nível do corpo", () => {
  for (const bad of ["a\0b", "\ud800"]) {
    for (const body of [{ a: bad }, { a: { b: bad } }, { a: [{ b: bad }] }]) {
      expect(() => rejectInvalidText(body)).toThrow("INVALID_INPUT");
    }
  }
  expect(() => rejectInvalidText({ a: ["☕", null, 1, { b: true }] })).not.toThrow();
  expect(() => rejectInvalidText(undefined)).not.toThrow();
});

test("o dia usado em saldos, lançamentos e preços vira à meia-noite da fazenda", () => {
  expect(farmDay(new Date("2026-06-09T02:59:59.999Z"))).toBe("2026-06-08");
  expect(farmDay(new Date("2026-06-09T03:00:00.000Z"))).toBe("2026-06-09");
  expect(farmDay(new Date("2018-12-12T02:00:00.000Z"))).toBe("2018-12-12");
});
