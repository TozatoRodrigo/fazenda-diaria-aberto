import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Place } from "./cipher.js";
import { readSale } from "./lot-sale.js";
import type { Lot, StockLine } from "./lots-api.js";
import { moveLot, readHistory, tell, tellRest } from "./lots-api.js";
import { changesOf, fieldsOf, missingOf, undoOf } from "./review-api.js";
import { parseRoute } from "./route.js";
import { id, open, reply, said, serve } from "./testing.js";
import { cattle, readCattle } from "./trade-cattle.js";
import { readWeighing, totalOf, weighing } from "./trade-weighing.js";
import type { Fields } from "./work-draft.js";
import { isKnown, offered } from "./works.js";

// 23h55 de 8 de junho na fazenda. Em UTC já é dia 9.
beforeEach(() => vi.useFakeTimers({ now: new Date("2026-06-09T02:55:00.000Z") }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const day = "2026-06-08";
const south: Place = { id: id(306), label: "Corte Sul", activity: "beef", unit: "head" };
const tank: Place = { id: id(301), label: "Tanque 1", activity: "milk", unit: "litre" };
const places = [tank, south];
const plain = (text: string | undefined | null) => text?.replaceAll("\u00a0", " ");
const nameOf = () => "Corte Sul";

const moved = (kind: "cattle_in" | "cattle_out", heads: number | null = 3) =>
  ({ kind, lotId: south.id, heads, unit: "head" }) as const;
const weighed = (
  basis: "average" | "sample_average" | "total_live" | "carcass" = "average",
  kg = "450",
  heads: number | null = 12,
) =>
  ({
    kind: "weighing",
    lotId: south.id,
    heads,
    unit: "head",
    weight: { basis, kg, weighedOn: day },
  }) as const;

const wrongMove = (fields: Fields, from: Place[] | null = places) => {
  const read = readCattle({ day, kind: "cattle_in", heads: "3", ...fields }, from);
  return "errors" in read ? read.errors : null;
};
const wrongWeight = (fields: Fields) => {
  const read = readWeighing({ day, basis: "average", kg: "450", heads: "12", ...fields }, places);
  return "errors" in read ? read.errors : null;
};

test("F09-CA1 • Gado oferece a entrada, a saída e a pesagem", () => {
  const beef = offered().find(({ name }) => name === "Gado");
  expect(beef?.forms.map(({ trade }) => trade)).toEqual([cattle, weighing]);
});

test.each(["cattle_in", "cattle_out"] as const)("F09-CA1 • 3 cabeças no Corte Sul: %s", (kind) => {
  expect(readCattle({ day, kind, heads: "3", lotId: south.id }, places)).toEqual({
    work: { day, place: "Corte Sul", operation: moved(kind) },
  });
  const direction = kind === "cattle_in" ? "in" : "out";
  const effect = { lot: south.id, quantity: "3", unit: "head", direction };
  expect(cattle.effects(moved(kind))).toEqual([effect]);
});

test("F09-CA3 • sem lote nem contagem, o que se sabe vai com a falta escrita", () => {
  for (const list of [places, [], null])
    expect(readCattle({ day, kind: "cattle_out", heads: " " }, list)).toEqual({
      work: { day, place: null, operation: { ...moved("cattle_out", null), lotId: null } },
    });
  const known = { ...moved("cattle_out", null), lotId: null };
  expect(cattle.summary(known, null)).toEqual({
    title: "Saída de gado · Sem contagem",
    place: "Lote a conferir",
  });
  expect(cattle.effects(known)).toEqual([]);
  expect(missingOf({ operation: known }, null)).toEqual(["lot", "heads"]);
});

test("F09-CA3 • a tela não escolhe entre entrada e saída pela pessoa", () => {
  expect(wrongMove({ kind: "" })).toEqual({ kind: "Escolha se o gado entrou ou saiu." });
  expect(wrongMove({ kind: "weighing" })).toEqual({ kind: "Escolha se o gado entrou ou saiu." });
  expect(cattle.suggest()).toEqual({ day });
});

test.each(["1,5", "1.5", "0", "-3", "três", "1234567890123"])(
  "F09-CA3 • “%s” não é um número de cabeças",
  (heads) => {
    const heading = { heads: "Use um número inteiro de cabeças, maior que zero, como 3." };
    expect(wrongMove({ heads })).toEqual(heading);
    expect(wrongWeight({ heads })).toEqual(heading);
  },
);

test("F09-CA3 • o dia que ainda não chegou e o lote que não é de gado não são gravados", () => {
  const late = { day: "Use o dia de hoje ou um dia anterior." };
  expect(wrongMove({ day: "2026-06-09" })).toEqual(late);
  expect(wrongWeight({ day: "2026-06-09" })).toEqual(late);
  expect(wrongMove({ day: "" })).toEqual({ day: "Informe o dia em que o gado entrou ou saiu." });
  expect(wrongWeight({ day: "" })).toEqual({ day: "Informe o dia da pesagem." });
  const lot = { lotId: "Escolha um lote da lista ou use Conferir depois." };
  expect(wrongMove({ lotId: tank.id })).toEqual(lot);
  expect(wrongMove({ lotId: south.id }, null)).toEqual(lot);
});

test("F09-CA2 • 12 cabeças com média de 450 kg vivos: a base de 5.400 kg vem com a data", () => {
  const fields = { day, basis: "average", kg: "450", heads: "12", lotId: south.id };
  expect(readWeighing(fields, places)).toEqual({
    work: { day, place: "Corte Sul", operation: weighed() },
  });
  const { title, detail, place } = weighing.summary(weighed(), "Corte Sul");
  expect([title, detail, place].map(plain)).toEqual([
    "Pesagem · 450 kg vivos por cabeça",
    "Média de 12 cabeças · base de 5.400 kg vivos",
    "Corte Sul",
  ]);
});

test("F09-CA2 • a conta da média é exata até o grama", () => {
  expect(plain(totalOf("450", 12))).toBe("5.400 kg vivos");
  expect(plain(totalOf("0.1", 3))).toBe("0,3 kg vivos");
  expect(plain(totalOf("0.001", 7))).toBe("0,007 kg vivos");
  expect(plain(totalOf("433.333", 3))).toBe("1.299,999 kg vivos");
  expect(plain(totalOf("999999999999.999", 999_999_999_999))).toBe(
    "999.999.999.998.999.000.000.000,001 kg vivos",
  );
});

test("F09-CA2 • média, amostra, peso total e carcaça não se confundem, e só a média tem base", () => {
  const told = (...of: Parameters<typeof weighed>) => {
    const { title, detail } = weighing.summary(weighed(...of), null);
    return [plain(title), plain(detail)];
  };
  expect(told("sample_average", "450", 4)).toEqual([
    "Pesagem · 450 kg vivos por cabeça, na amostra",
    "Média de uma amostra de 4 cabeças",
  ]);
  expect(told("total_live", "5400")).toEqual([
    "Pesagem · 5.400 kg vivos",
    "Peso vivo de 12 cabeças",
  ]);
  expect(told("carcass", "2700")).toEqual([
    "Pesagem · 2.700 kg de carcaça",
    "Carcaça pesada de 12 cabeças",
  ]);
  expect(told("average", "450", null)).toEqual([
    "Pesagem · 450 kg vivos por cabeça",
    "Média por cabeça · falta a contagem para saber o total",
  ]);
  expect(told("carcass", "2700", null)[1]).toBe("Carcaça pesada, sem contagem");
});

test("F09-CA2 • sem peso, ou sem dizer o que ele é, não há pesagem", () => {
  expect(wrongWeight({ kg: " " })).toEqual({
    kg: "Informe o peso em kg. Sem peso não há pesagem.",
  });
  for (const kg of ["0", "0,000", "-1", "450.5", "1,2345", "x"])
    expect(wrongWeight({ kg }), kg).toEqual({
      kg: "Use um número maior que zero, com até três casas depois da vírgula.",
    });
  expect(wrongWeight({ basis: "" })).toEqual({ basis: "Escolha o que este peso quer dizer." });
  // Sem escolher, cada erro aparece de uma vez, na ordem dos campos.
  expect(Object.keys(wrongWeight({ basis: "", kg: "", heads: "1,5" }) ?? {})).toEqual([
    "basis",
    "heads",
    "kg",
  ]);
});

test("F09-CA4 • a pesagem não move cabeça e, desfeita, só deixa de valer no lote", () => {
  expect(weighing.effects(weighed())).toEqual([]);
  expect(undoOf({ operation: weighed() }, [])).toEqual({
    title: "Esta pesagem deixa de valer no lote",
    name: "Ligar ao original",
  });
  expect(undoOf({ operation: moved("cattle_out") }, [])?.name).toBe(
    "Ligar e devolver 3\u00a0cabeças",
  );
  // Conferir exige o saldo do lote, mesmo sem mudar esse saldo.
  expect(missingOf({ operation: weighed() }, { physical: null } as Lot)).toEqual(["opening"]);
});

test("F09-CA3 • a pesagem incompleta ou fora do formato não é aceita como registro", () => {
  expect(isKnown(weighed())).toBe(true);
  expect(isKnown(moved("cattle_in"))).toBe(true);
  expect(isKnown({ ...weighed(), lotId: null, heads: null })).toBe(true);
  for (const wrong of [
    { heads: 1.5 },
    { heads: 0 },
    { heads: "12" },
    { unit: "kgLive" },
    { lotId: "306" },
    { weight: null },
    { weight: { ...weighed().weight, kg: "0" } },
    { weight: { ...weighed().weight, basis: "guess" } },
    { weight: { basis: "average", kg: "450" } },
  ])
    expect(isKnown({ ...weighed(), ...wrong }), JSON.stringify(wrong)).toBe(false);
});

test("F09-CA2 • a correção abre com a pesagem escrita e o histórico diz o que mudou", () => {
  const before = { day, operation: weighed("average", "450.5") };
  expect(fieldsOf(before)).toEqual({
    day,
    lotId: south.id,
    heads: "12",
    basis: "average",
    kg: "450,5",
  });
  expect(readWeighing(fieldsOf(before), places)).toEqual({
    work: { day, place: "Corte Sul", operation: before.operation },
  });
  const after = { day, operation: weighed("total_live", "5406", 11) };
  expect(changesOf(before, after, nameOf).map(plain)).toEqual([
    "Peso: antes 450,5 kg por cabeça, na média, agora 5.406 kg de peso vivo no total",
    "Cabeças pesadas: antes 12 cabeças, agora 11 cabeças",
  ]);
  const out = { day, operation: moved("cattle_out", 10) };
  const fewer = { day, operation: moved("cattle_out", 4) };
  expect(changesOf(out, fewer, nameOf).map(plain)).toEqual([
    "Cabeças: antes 10 cabeças, agora 4 cabeças",
  ]);
});

test("F09-CA1 • 8 cabeças com o motivo, e zero é resposta", () => {
  const typed = { heads: "8", reason: "missing_data", day } as const;
  expect(readSale(typed)).toEqual({
    move: { kind: "eligible", eligibleHeads: 8, reason: "missing_data", day },
  });
  expect(readSale({ ...typed, heads: "0" })).toMatchObject({ move: { eligibleHeads: 0 } });
});

test("F09-CA3 • em branco, fração, sem motivo ou dia futuro não mudam as cabeças para vender", () => {
  const wrong = (more: Partial<Parameters<typeof readSale>[0]>) => {
    const read = readSale({ heads: "8", reason: "other", day, ...more });
    return "wrong" in read ? said(read.wrong) : null;
  };
  expect(wrong({ heads: " " })).toEqual({
    heads: "Escreva quantas cabeças podem ser vendidas. Se nenhuma pode, escreva 0.",
  });
  for (const heads of ["1,5", "-1", "oito"])
    expect(wrong({ heads }), heads).toEqual({
      heads: "Escreva um número inteiro de cabeças, como 8.",
    });
  expect(wrong({ reason: null })).toEqual({ reason: "Escolha o motivo da mudança." });
  expect(wrong({ day: "2026-06-09" })).toEqual({
    day: "Este dia ainda não chegou. Escolha hoje ou um dia que já passou.",
  });
});

test("F09-CA8 • a mudança vai com a versão que estava na tela, e a versão antiga é recusada", async () => {
  const receipt = { id: south.id, version: 4, receivedAt: "2026-06-08T19:35:00.000Z" };
  const calls = serve(reply(201, receipt), reply(409, { code: "VERSION_CONFLICT" }));
  const { farm } = open();
  const move = { kind: "eligible", eligibleHeads: 6, reason: "mismatch", day } as const;
  await moveLot(farm, { id: south.id, version: 3 }, move, id(700));
  await expect(moveLot(farm, { id: south.id, version: 3 }, move, id(701))).rejects.toMatchObject({
    rule: "VERSION_CONFLICT",
  });
  expect(calls[0]?.path).toBe(`/api/lots/${south.id}/moves`);
  expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ expectedVersion: 3, ...move });
});

const line = (more: Partial<StockLine>): StockLine => ({
  id: id(900),
  originId: id(701),
  day,
  kind: "exit",
  direction: "out",
  quantity: "10",
  unit: "head",
  reason: null,
  physicalAfter: "2",
  reservedAfter: "0",
  ...more,
});

test("F09-CA1 • a saída que baixa as cabeças para vender conta tudo na mesma linha", () => {
  const drop = line({ eligibleBefore: 8, eligibleAfter: 2 });
  expect(plain(tell(drop).what)).toBe("Saída: menos 10 cabeças");
  expect(tellRest(drop).map(plain)).toEqual([
    "Cabeças para vender: antes 8 cabeças, agora 2 cabeças.",
  ]);
});

test("F09-CA1 • corrigir uma entrada pode passar por mais aptas do que cabeças, e o histórico abre", async () => {
  // Entraram 3 em vez de 1: a primeira linha desfaz as 3 e a segunda põe a certa.
  const items = [
    line({ id: id(902), kind: "adjustment", direction: "in", quantity: "1", physicalAfter: "3" }),
    line({ id: id(901), kind: "adjustment", quantity: "3", eligibleBefore: 5, eligibleAfter: 3 }),
  ];
  serve(reply(200, { items, nextCursor: null }));
  const { farm } = open();
  expect(await readHistory(farm, south.id, 20)).toEqual({ items, nextCursor: null });
});

test("F09-CA1 • cabeças para vender têm endereço próprio, só com o identificador do lote", () => {
  const at = { task: "sale", lot: south.id };
  expect(parseRoute(`#/lotes/${south.id}/venda`)).toEqual({ screen: "lots", at });
  expect(parseRoute(`#/lotes/${south.id}/saldo`)).toMatchObject({ at: { task: "balance" } });
  expect(parseRoute(`#/lotes/${south.id}`)).toMatchObject({ at: { task: "read" } });
  expect(parseRoute("#/lotes/306/venda")).not.toMatchObject({ at: { task: "sale" } });
  expect(parseRoute("#/anotar/gado")).toMatchObject({ screen: "work", form: "cattle" });
  expect(parseRoute("#/anotar/gado/pesagem")).toMatchObject({ screen: "work", form: "weighing" });
});
