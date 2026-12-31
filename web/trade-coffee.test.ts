import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Place } from "./cipher.js";
import type { Lot } from "./lots-api.js";
import { changesOf, fieldsOf, missingOf, tellUndone, tellWork, undoOf } from "./review-api.js";
import { id } from "./testing.js";
import type { Asked, Of } from "./trade.js";
import { harvesting } from "./trade-harvest.js";
import { processing } from "./trade-processing.js";
import type { Fields } from "./work-draft.js";
import { isKnown, placeOf } from "./works.js";

// 23h55 de 8 de junho na fazenda. Em UTC já é dia 9.
beforeEach(() => vi.useFakeTimers({ now: new Date("2026-06-09T02:55:00.000Z") }));
afterEach(() => vi.useRealTimers());

const day = "2026-06-08";
const sul: Place = { id: id(306), label: "Talhão Sul", activity: "coffee", unit: "kgHarvest" };
const conilon: Place = { id: id(307), label: "Conilon", activity: "coffee", unit: "bag60kg" };
const tank: Place = { id: id(301), label: "Tanque 1", activity: "milk", unit: "litre" };
const places = [tank, sul, conilon];
const nameOf = (lot: string) => places.find((place) => place.id === lot)?.label ?? "Outro";
/** O espaço que não quebra a linha vira espaço comum, para a frase se ler aqui. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll("\u00a0", " "));

const harvest = (part: Partial<Of<"coffee_harvest">> = {}): Of<"coffee_harvest"> => ({
  kind: "coffee_harvest",
  lotId: sul.id,
  quantity: "900",
  unit: "kgHarvest",
  ...part,
});
const milling = (part: Partial<Of<"coffee_processing">> = {}): Of<"coffee_processing"> => ({
  kind: "coffee_processing",
  lotId: sul.id,
  consumedKg: "750",
  outputLotId: conilon.id,
  bags: "5",
  unit: "bag60kg",
  ...part,
});
const nothing = { lotId: null, consumedKg: null, outputLotId: null, bags: null };

test("F08-CA1 • 900 kg no Talhão Sul, e em branco o que não se sabe", () => {
  const read = (fields: Fields) => harvesting.read({ day, ...fields }, places);
  expect(read({ quantity: "900", lot: sul.id })).toEqual({
    work: { day, place: "Talhão Sul", operation: harvest() },
  });
  expect(read({ quantity: "1.840,5", lot: "" })).toEqual({
    work: { day, place: null, operation: harvest({ lotId: null, quantity: "1840.5" }) },
  });
  expect(read({ quantity: " " })).toEqual({
    work: { day, place: null, operation: harvest({ lotId: null, quantity: null }) },
  });
});

test("F08-CA2 • 750 kg usados e 5 sacas medidas vão como foram escritos, sem conta entre eles", () => {
  const fields = { day, used: "750", origin: sul.id, bags: "5", output: conilon.id };
  expect(processing.read(fields, places)).toEqual({
    work: { day, place: "Talhão Sul → Conilon", operation: milling() },
  });
  // 750 kg dariam 12,5 sacas. Sem a medida, o número fica desconhecido.
  expect(processing.read({ ...fields, bags: "" }, places)).toEqual({
    work: { day, place: "Talhão Sul → Conilon", operation: milling({ bags: null }) },
  });
  expect(processing.read({ ...fields, used: "" }, places)).toEqual({
    work: { day, place: "Talhão Sul → Conilon", operation: milling({ consumedKg: null }) },
  });
});

test("F08-CA3 • sem a lista de lotes ou sem saber nada, o beneficiamento vai com tudo em falta", () => {
  for (const list of [places, [], null])
    expect(processing.read({ day }, list)).toEqual({
      work: { day, place: null, operation: milling(nothing) },
    });
  expect(processing.read({ day, output: conilon.id }, places)).toMatchObject({
    work: { place: "Conilon", operation: { lotId: null, outputLotId: conilon.id } },
  });
});

test("F08-CA3 • um lote de outra unidade ou de outra atividade não entra no lugar do certo", () => {
  const wrong = "Escolha um lote da lista ou use Conferir depois.";
  expect(harvesting.read({ day, lot: conilon.id }, places)).toEqual({ errors: { lot: wrong } });
  expect(harvesting.read({ day, lot: tank.id }, places)).toEqual({ errors: { lot: wrong } });
  expect(processing.read({ day, origin: conilon.id, output: sul.id }, places)).toEqual({
    errors: { origin: wrong, output: wrong },
  });
});

test("F08-CA3 • zero, número mal escrito e dia que não chegou apontam cada campo", () => {
  const number = "Use um número maior que zero, com até três casas depois da vírgula.";
  for (const typed of ["0", "0,000", "-3", "12.5", "1,2345", "doze"]) {
    expect(harvesting.read({ day, quantity: typed }, places)).toEqual({
      errors: { quantity: number },
    });
    expect(processing.read({ day, used: typed, bags: typed }, places)).toEqual({
      errors: { used: number, bags: number },
    });
  }
  const late = { errors: { day: "Use o dia de hoje ou um dia anterior." } };
  for (const trade of [harvesting, processing])
    expect(trade.read({ day: "2026-06-09" }, places)).toEqual(late);
  expect(harvesting.read({}, places)).toEqual({ errors: { day: "Informe o dia da colheita." } });
  expect(processing.read({}, places)).toEqual({
    errors: { day: "Informe o dia do beneficiamento." },
  });
});

test("F08-CA3 • o registro com falta é aceito, e o de unidade trocada ou com zero não", () => {
  for (const known of [
    harvest(),
    harvest({ lotId: null, quantity: null }),
    milling(),
    milling(nothing),
  ])
    expect(isKnown(known)).toBe(true);
  for (const wrong of [
    { ...harvest(), unit: "bag60kg" },
    { ...milling(), unit: "kgHarvest" },
    harvest({ quantity: "0" }),
    milling({ bags: "0" }),
    milling({ consumedKg: "0" }),
    milling({ outputLotId: "conilon" }),
  ])
    expect(isKnown(wrong)).toBe(false);
});

test("F08-CA3 • o resumo diz o que falta e não põe zero no lugar", () => {
  expect(plain(harvesting.summary(harvest(), "Talhão Sul"))).toEqual({
    title: "Colheita · 900 kg",
    place: "Talhão Sul",
  });
  expect(harvesting.summary(harvest({ lotId: null, quantity: null }), null)).toEqual({
    title: "Colheita · Sem quantidade",
    place: "Lote a conferir",
  });
  const tell = (part: Parameters<typeof milling>[0]) => {
    const operation = milling(part);
    return plain(processing.summary(operation, placeOf(operation, nameOf)));
  };
  expect(tell({})).toEqual({
    title: "Café beneficiado · 5 sacas de 60 kg",
    detail: "usou 750 kg",
    place: "Talhão Sul → Conilon",
  });
  expect(tell(nothing)).toEqual({
    title: "Café beneficiado · Sacas a informar",
    detail: "kg usados a informar",
    place: "Lotes a conferir",
  });
  expect(tell({ outputLotId: null, bags: null })).toEqual({
    title: "Café beneficiado · Sacas a informar",
    detail: "usou 750 kg",
    place: "De Talhão Sul, destino a conferir",
  });
  expect(tell({ lotId: null })).toMatchObject({ place: "Para Conilon, origem a conferir" });
});

test("F08-CA3 • a recusa por falta de dado aponta só os campos em falta", () => {
  expect(processing.missing(milling(nothing))).toEqual(["origin", "used", "output", "bags"]);
  expect(processing.wrong?.("INCOMPLETE_DATA", milling({ bags: null }))).toEqual({
    bags: "Informe as sacas medidas. Sem elas o registro não pode ser conferido.",
  });
  expect(harvesting.wrong?.("INCOMPLETE_DATA", harvest({ lotId: null }))).toEqual({
    lot: "Escolha o lote. Sem ele o registro não pode ser conferido.",
  });
  // Com tudo preenchido, falta o saldo de um lote, e nenhum campo resolve isso.
  for (const refused of [
    processing.wrong?.("INCOMPLETE_DATA", milling()),
    harvesting.wrong?.("INCOMPLETE_DATA", harvest()),
  ])
    expect(refused).toBeNull();
  const blank = { physical: null } as Lot;
  expect(missingOf({ operation: milling() }, blank)).toEqual(["opening"]);
  expect(missingOf({ operation: milling({ bags: null }) }, blank)).toEqual(["bags", "opening"]);
  expect(missingOf({ operation: milling({ bags: null }) }, null)).toEqual(["bags"]);
});

const asked: Asked = { task: "approve", state: "pending", counted: null };

test("F08-CA2 • mais de 60 kg por saca usada é o único teto, e a conta não erra por um fio", () => {
  const over = "As sacas pesam mais que o café usado";
  const why = (consumedKg: string, bags: string) =>
    processing.why?.("INVALID_STATE", milling({ consumedKg, bags }), null, asked)?.[0] ?? null;
  expect(why("750", "13")).toBe(over);
  expect(why("750", "12.501")).toBe(over);
  expect(why("0.3", "0.006")).toBe(over);
  // No teto o servidor aceita. Se ele recusou, foi por outra coisa.
  expect(why("750", "12.5")).toBeNull();
  expect(why("0.3", "0.005")).toBeNull();
  const heavy = milling({ bags: "13" });
  expect(processing.wrong?.("INVALID_STATE", heavy)).toEqual({
    bags: "As sacas pesam mais que o café usado. Confira os kg e as sacas.",
  });
  expect(processing.wrong?.("INVALID_STATE", milling())).toBeNull();
  // Ligar ao original não passa pelo teto.
  const linking: Asked = { ...asked, task: "duplicate", state: "reviewed" };
  expect(processing.why?.("INVALID_STATE", heavy, null, linking)).toBeNull();
});

test("F08-CA4 • toda recusa do beneficiamento diz que os dois lotes continuam iguais", () => {
  const refusals = [
    ["INSUFFICIENT_STOCK", asked],
    ["INSUFFICIENT_STOCK", { ...asked, task: "duplicate", state: "reviewed" }],
    ["INSUFFICIENT_STOCK", { ...asked, task: "correct", state: "reviewed" }],
    ["BEFORE_OPENING", asked],
    ["INVALID_DESTINATION", asked],
  ] as const;
  const told = refusals.map(([refusal, asked]) =>
    processing.why?.(refusal, milling(), null, asked),
  );
  for (const one of told)
    expect(one?.[1]).toContain("Nada foi gravado e os dois lotes continuam como estavam.");
  expect(told.map((one) => one?.[0])).toEqual([
    "O lote colhido não tem todo este café",
    "Parte destas sacas já saiu do lote",
    "Um dos lotes ficaria com menos de zero",
    "O saldo do lote já conta este café",
    "Um dos lotes não serve para este registro",
  ]);
  const counted: Asked = { ...asked, counted: "Conilon" };
  expect(processing.why?.("BEFORE_OPENING", milling(), "2026-06-10", counted)?.[1]).toContain(
    "Conilon foi contado em 10 de junho, depois deste dia.",
  );
});

test("F08-CA4 • o conferido tira de um lote e põe no outro, e desfazer conta os dois lados", () => {
  const effects = processing.effects(milling());
  expect(effects).toEqual([
    { lot: sul.id, quantity: "750", unit: "kgHarvest", direction: "out" },
    { lot: conilon.id, quantity: "5", unit: "bag60kg", direction: "in" },
  ]);
  const lots = places.map(({ id, label }) => ({ id, label }) as Lot);
  expect(plain(undoOf({ operation: milling() }, lots))).toEqual({
    title: "Voltam 750 kg para Talhão Sul e saem 5 sacas de 60 kg de Conilon",
    name: "Ligar e desfazer",
  });
  expect(plain(undoOf({ operation: milling({ consumedKg: "60", bags: "1" }) }, []))).toMatchObject({
    title: "Voltam 60 kg para o lote e sai 1 saca de 60 kg do lote",
  });
  expect(plain(effects.map((effect) => tellUndone(effect, nameOf)))).toEqual([
    "Tirava 750 kg de Talhão Sul. Agora não tira.",
    "Somava 5 sacas de 60 kg em Conilon. Agora não soma.",
  ]);
  expect(plain(undoOf({ operation: harvest() }, lots))).toEqual({
    title: "Saem 900 kg de Talhão Sul",
    name: "Ligar e tirar 900 kg",
  });
});

test("F08-CA2 • a correção parte dos quatro dados e conta o que mudou em cada um", () => {
  const before = { day, operation: milling({ bags: null, outputLotId: null }) };
  expect(fieldsOf(before)).toEqual({ day, used: "750", origin: sul.id, bags: "", output: "" });
  const after = { day, operation: milling({ consumedKg: "740" }) };
  expect(plain(changesOf(before, after, nameOf))).toEqual([
    "Café usado: antes 750 kg, agora 740 kg",
    "Lote beneficiado: antes a conferir, agora Conilon",
    "Sacas: antes a informar, agora 5 sacas de 60 kg",
  ]);
  expect(plain(tellWork(after, nameOf))).toBe(
    "740 kg de Talhão Sul · 5 sacas de 60 kg em Conilon · 8 de junho",
  );
  expect(plain(tellWork({ day, operation: milling(nothing) }, nameOf))).toBe(
    "Kg a informar de lote a conferir · sacas a informar em lote a conferir · 8 de junho",
  );
  expect(plain(tellWork({ day, operation: harvest({ quantity: null }) }, nameOf))).toBe(
    "Sem quantidade · Talhão Sul · 8 de junho",
  );
});
