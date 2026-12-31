import { afterEach, expect, test } from "vitest";
import { language, languages } from "./language.js";
import { measure, money } from "./numbers.js";
import { arrivalOf, atHour, briefDay, dayKey, dayOf, hourOf, nameDay, nameMonth } from "./time.js";

afterEach(() => language.put("pt-BR"));

/** O mesmo pedido nos três idiomas, com espaço comum no lugar do que não quebra. */
const inEach = (say: () => string) =>
  languages.map((one) => {
    language.put(one);
    return say().replaceAll("\u00a0", " ");
  });

const instant = "2026-06-08T19:35:00.000Z";
const today = Date.parse(instant);

test("F28-CA8 • 8 de junho de 2026, 16h35 e R$ 1.234,50 no jeito de cada idioma", () => {
  expect(inEach(() => dayOf(instant, today))).toEqual(["8 de junho", "June 8", "8 de junio"]);
  expect(inEach(() => hourOf(instant))).toEqual(["16h35", "4:35 PM", "16:35"]);
  expect(inEach(() => money(123_450))).toEqual(["R$ 1.234,50", "R$ 1,234.50", "R$ 1.234,50"]);
});

test("F28-CA8 • o ano, o mês e a hora no meio da frase", () => {
  expect(inEach(() => nameDay("2025-12-31", today))).toEqual([
    "31 de dezembro de 2025",
    "December 31, 2025",
    "31 de diciembre de 2025",
  ]);
  expect(inEach(() => nameDay("2026-06-01", today))).toEqual([
    "1º de junho",
    "June 1",
    "1 de junio",
  ]);
  expect(inEach(() => nameMonth("2026-06"))).toEqual([
    "junho de 2026",
    "June 2026",
    "junio de 2026",
  ]);
  expect(inEach(() => atHour(instant))).toEqual(["às 16h35", "at 4:35 PM", "a las 16:35"]);
  expect(inEach(() => atHour("2026-06-08T04:05:00.000Z"))).toEqual([
    "às 01h05",
    "at 1:05 AM",
    "a la 01:05",
  ]);
  const trip = { occurredAt: "2026-06-09T02:50:00.000Z", receivedAt: "2026-06-09T03:03:00.000Z" };
  expect(inEach(() => arrivalOf(trip))).toEqual([
    "em 9 de junho, às 00h03",
    "on June 9 at 12:03 AM",
    "el 9 de junio, a las 00:03",
  ]);
});

test("F28-CA8 • o dia curto traz o dia e o mês certos, o ano inteiro", () => {
  expect(inEach(() => briefDay(instant))).toEqual(["08/06", "Jun 8", "08/06"]);
  // 23h59 e 00h00 na fazenda: em UTC, os dois já são do dia 1º.
  expect(inEach(() => briefDay("2026-02-01T02:59:00.000Z"))).toEqual(["31/01", "Jan 31", "31/01"]);
  expect(inEach(() => briefDay("2026-02-01T03:00:00.000Z"))).toEqual(["01/02", "Feb 1", "01/02"]);
  const months = Array.from({ length: 12 }, (_, month) => Date.UTC(2026, month, 5, 12));
  language.put("en");
  expect(months.map((month) => briefDay(month)).join(" ")).toBe(
    "Jan 5 Feb 5 Mar 5 Apr 5 May 5 Jun 5 Jul 5 Aug 5 Sep 5 Oct 5 Nov 5 Dec 5",
  );
});

test("F28-CA8 • o dia é o da fazenda nos três idiomas, e o do contrato não muda", () => {
  expect(inEach(() => dayOf("2026-06-09T02:30:00.000Z", today))).toEqual([
    "8 de junho",
    "June 8",
    "8 de junio",
  ]);
  expect(inEach(() => dayKey("2026-06-09T02:30:00.000Z"))).toEqual(Array(3).fill("2026-06-08"));
});

test("F28-CA8 • a unidade muda de nome e não é convertida", () => {
  expect(inEach(() => measure("702.125", "kgLive"))).toEqual([
    "702,125 kg vivos",
    "702.125 kg live weight",
    "702,125 kg vivos",
  ]);
  expect(inEach(() => measure("1500", "bag60kg"))).toEqual([
    "1.500 sacas de 60 kg",
    "1,500 bags of 60 kg",
    "1.500 sacos de 60 kg",
  ]);
});
