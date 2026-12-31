import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { absence } from "./trade-absence.js";
import { isKnown, offered, tellOffers, tradeFor } from "./works.js";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-06-08T19:35:00Z") });
});
afterEach(() => vi.useRealTimers());

const coffee = { kind: "no_activity", activity: "coffee" } as const;

test("F14-CA2 • Anotar oferece Dia sem movimento, com o dia de hoje sugerido", () => {
  const area = offered().find(({ name }) => name === "Dia sem movimento");
  expect(area && tellOffers(area)).toBe("Atividade que parou no dia");
  expect(tradeFor("absence")).toBe(absence);
  expect(absence.suggest()).toEqual({ day: "2026-06-08" });
});

test("F14-CA2 • a declaração leva só a atividade e o dia", () => {
  expect(absence.read({ activity: "coffee", day: "2026-06-08" }, [])).toEqual({
    work: { day: "2026-06-08", place: null, operation: coffee },
  });
  expect(isKnown(coffee)).toBe(true);
  expect(isKnown({ kind: "no_activity", activity: "honey" })).toBe(false);
});

test("F14-CA8 • atividade e dia que faltam ou não valem têm erro no próprio campo", () => {
  expect(absence.read({}, [])).toEqual({
    errors: {
      activity: "Escolha a atividade que ficou sem movimento.",
      day: "Escolha o dia sem movimento.",
    },
  });
  expect(absence.read({ activity: "coffee", day: "2026-06-09" }, [])).toEqual({
    errors: { day: "Este dia ainda não chegou. Escolha hoje ou um dia que já passou." },
  });
});

test("F14-CA2 • o que a autora lê na devolução não fala de registro, quantidade ou pessoa", () => {
  const told = absence.words().returned ?? "";
  expect(told).toContain("Confira a atividade e o dia");
  for (const word of ["Beto", "colheita", "registro", "outra pessoa", "outro"])
    expect(told, word).not.toContain(word);
  expect(told).not.toMatch(/\d/);
});

test("F14-CA2 • a recusa por movimento manda conferir a atividade no dia, sem prometer que gravou", () => {
  const asked = { task: "approve", state: "pending", counted: null } as const;
  const [, text] = absence.why?.("INVALID_STATE", coffee, null, asked) ?? [];
  expect(text).toContain("Nada foi gravado");
  expect(text).toContain("Café");
});
