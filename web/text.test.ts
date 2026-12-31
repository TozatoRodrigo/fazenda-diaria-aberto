import { expect, test } from "vitest";
import { countNotes, countPoints, createKey, excerpt, textProblem } from "./note.js";
import { parseRoute } from "./route.js";
import { id } from "./testing.js";
import { dayOf, hourOf } from "./time.js";

test("CA4 • 8.000 pontos de código passam, 8.001 e só espaços não", () => {
  const full = `${"a".repeat(7997)}\ná🐄`;
  expect(countPoints(full)).toBe(8000);
  expect(full.length).toBe(8001);
  expect(textProblem(full)).toBeNull();
  expect(textProblem(`${full}b`)).toBe("TOO_LONG");
  expect(textProblem(" \n\t\u00a0\n")).toBe("BLANK");
  expect(textProblem("")).toBe("BLANK");
});

test("M2 • cada intenção de salvar ganha uma chave UUID v4 própria", () => {
  const keys = Array.from({ length: 200 }, createKey);
  for (const key of keys)
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(new Set(keys).size).toBe(200);
});

test("CA3 • o trecho da lista corta entre palavras e nunca parte um emoji", () => {
  expect(excerpt("  Porteira\n\ndo   pasto 3 ")).toBe("Porteira do pasto 3");
  expect(excerpt("Trocamos o trinco da porteira", 20)).toBe("Trocamos o trinco…");
  expect(excerpt("🐄".repeat(30), 20)).toBe(`${"🐄".repeat(20)}…`);
});

test("M1 • a contagem concorda com o número", () => {
  expect([0, 1, 2, 1234].map(countNotes)).toEqual([
    "0 anotações",
    "1 anotação",
    "2 anotações",
    "1.234 anotações",
  ]);
});

test("CA3 • dia e hora são os da fazenda, qualquer que seja o fuso do aparelho", () => {
  const today = Date.parse("2026-06-08T19:35:00Z");
  expect(hourOf("2026-06-08T19:35:00Z")).toBe("16h35");
  expect(hourOf("2026-06-08T03:05:00Z")).toBe("00h05");
  expect(dayOf("2026-06-08T02:59:59Z", today)).toBe("7 de junho");
  expect(dayOf("2026-06-08T03:00:00Z", today)).toBe("8 de junho");
  expect(dayOf("2026-06-01T12:00:00Z", today)).toBe("1º de junho");
  expect(dayOf("2026-01-01T02:59:59Z", today)).toBe("31 de dezembro de 2025");
});

test("CA8 • endereço desconhecido abre o início, e só um identificador abre anotação", () => {
  expect(parseRoute("")).toEqual({ screen: "home" });
  expect(parseRoute("#/toString")).toEqual({ screen: "home" });
  expect(parseRoute("#/anotar/livre")).toEqual({ screen: "write" });
  expect(parseRoute("#/diario")).toEqual({ screen: "diary", note: null });
  expect(parseRoute(`#/diario/${id(7)}`)).toEqual({ screen: "diary", note: id(7) });
  expect(parseRoute("#/diario/../session")).toEqual({ screen: "home" });
  expect(parseRoute("#/diario/qualquer")).toEqual({ screen: "diary", note: null });
});
