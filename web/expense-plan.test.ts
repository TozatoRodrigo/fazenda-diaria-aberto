import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "./api.js";
import {
  addRow,
  cutRow,
  duesOf,
  earlyOf,
  gapOf,
  type Plan,
  planFields,
  readPlan,
  readPlans,
  rowsOf,
  sharesOf,
  tellPlan,
} from "./expense-plan.js";
import { id, open, reply, serve, session } from "./testing.js";
import type { Fields } from "./work-draft.js";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-08T19:35:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const day = "2026-06-08";
const noted = { kind: "expense", category: "diesel", amountCents: 30_000, activity: null } as const;
const plain = (text: string) => text.replaceAll("\u00a0", " ");
/** O que a tela mostra errado, sem o espaço que não quebra. */
const errorsOf = (fields: Fields, current: Plan | null = null) => {
  const result = readPlan(fields, rowsOf(fields, current));
  if (!("errors" in result)) return null;
  return Object.fromEntries(
    Object.entries(result.errors).map(([name, text]) => [name, plain(text ?? "")]),
  );
};
const planOf = (fields: Fields, current: Plan | null = null) => {
  const result = readPlan(fields, rowsOf(fields, current));
  return "plan" in result ? result.plan : null;
};

/** O diesel de R$ 300 com uma parcela, como a tela começa e a gestão completa. */
const general: Fields = {
  ...planFields(noted, null),
  treatment: "cost",
  where: "general",
  "due-1-on": "2026-06-15",
};
const split: Fields = {
  ...general,
  where: "split",
  "share-coffee": "150",
  "share-beef": "90",
  "share-milk": "60",
  criterion: " horas de uso ",
};
const twice: Fields = {
  ...general,
  extra: "1,2",
  "due-1-amount": "100",
  "due-2-on": "2026-07-15",
  "due-2-amount": "200",
};

test("F11-CA2 • custo Geral de R$ 300 com uma parcela só vale o gasto inteiro", () => {
  expect(planOf(general)).toEqual({
    amountCents: 30_000,
    category: "diesel",
    treatment: {
      type: "cost",
      split: {
        criterion: "Tudo em Geral",
        parts: [{ activity: "general", amountCents: 30_000 }],
      },
    },
    installments: [{ dueOn: "2026-06-15", amountCents: 30_000 }],
  });
});

test("F11-CA3 • a divisão em Café, Gado e Leite soma os mesmos R$ 300", () => {
  expect(planOf(split)?.treatment).toEqual({
    type: "cost",
    split: {
      criterion: "horas de uso",
      parts: [
        { activity: "coffee", amountCents: 15_000 },
        { activity: "beef", amountCents: 9_000 },
        { activity: "milk", amountCents: 6_000 },
      ],
    },
  });
  expect(planOf({ ...split, "share-general": "0" })).toEqual(planOf(split));
});

test("F11-CA4 • a divisão que soma R$ 299,99 mostra o centavo que falta e não sai", () => {
  const short = { ...split, "share-milk": "59,99" };
  expect(errorsOf(short)).toEqual({
    shares: "A divisão não fecha. Falta R$ 0,01 para fechar R$ 300.",
  });
  expect(errorsOf({ ...split, "share-milk": "60,01" })).toEqual({
    shares: "A divisão não fecha. Passou R$ 0,01 de R$ 300.",
  });
});

test("F11-CA4 • critério em falta e centro só um aparecem no campo", () => {
  expect(errorsOf({ ...split, criterion: " " })).toEqual({
    criterion: "Escreva como você dividiu, como horas de uso.",
  });
  expect(
    errorsOf({ ...general, where: "split", "share-coffee": "300", criterion: "área" }),
  ).toEqual({ shares: "Divida entre duas atividades ou mais. Para uma só, escolha a atividade." });
});

test("F11-CA4 • nenhum centro se repete, porque cada um tem um campo só", () => {
  const plan = planOf({ ...split, "share-general": "0" });
  const parts = plan?.treatment.type === "cost" ? plan.treatment.split.parts : [];
  expect(new Set(parts.map(({ activity }) => activity)).size).toBe(parts.length);
  expect(sharesOf(split)).toEqual(["150", "90", "60", ""]);
});

test("F11-CA4 • as parcelas que não fecham R$ 300 mostram quanto falta e não saem", () => {
  expect(planOf(twice)?.installments).toEqual([
    { dueOn: "2026-06-15", amountCents: 10_000 },
    { dueOn: "2026-07-15", amountCents: 20_000 },
  ]);
  expect(errorsOf({ ...twice, "due-2-amount": "199,99" })).toEqual({
    dues: "As parcelas não fecham. Falta R$ 0,01 para fechar R$ 300.",
  });
  expect(errorsOf({ ...twice, "due-2-amount": "", "due-2-on": "" })).toEqual({
    "due-2-on": "Escolha o vencimento.",
    "due-2-amount": "Escreva um valor maior que zero, como 300 ou 13,40.",
    dues: "As parcelas não fecham. Falta R$ 200 para fechar R$ 300.",
  });
});

test("F11-CA4 • tudo em branco aponta cada campo que falta", () => {
  const blank = planFields({ ...noted, amountCents: null }, null);
  expect(errorsOf(blank)).toEqual({
    amount: "Escreva o valor do gasto.",
    treatment: "Escolha como este gasto conta.",
    "due-1-on": "Escolha o vencimento.",
  });
  expect(errorsOf({ ...general, where: "" })).toEqual({ where: "Escolha onde o custo entra." });
});

test("F11-CA5 • investimento e compra não levam divisão nem critério", () => {
  for (const treatment of ["investment", "purchase"])
    expect(planOf({ ...split, treatment })).toEqual({
      amountCents: 30_000,
      category: "diesel",
      treatment: { type: treatment },
      installments: [{ dueOn: "2026-06-15", amountCents: 30_000 }],
    });
});

test("F11-CA9 • as somas são em centavos inteiros", () => {
  const parts = ["0,10", "0,20", "299,70"];
  expect(plain(gapOf(parts, 30_000).text)).toBe("Fechou R$ 300.");
  expect(plain(gapOf(["100,00", ""], 30_000).text)).toBe("Falta R$ 200 para fechar R$ 300.");
  expect(gapOf(["100"], null).closed).toBe(false);
  expect(errorsOf({ ...general, amount: "300,005" })?.amount).toBe(
    "Escreva um valor maior que zero, como 300 ou 13,40.",
  );
});

const kept: Plan = {
  amountCents: 30_000,
  category: "diesel",
  treatment: {
    type: "cost",
    split: { criterion: "Tudo em Geral", parts: [{ activity: "general", amountCents: 30_000 }] },
  },
  installments: [
    { id: id(801), dueOn: "2026-06-15", amountCents: 10_000 },
    { id: id(802), dueOn: "2026-07-15", amountCents: 20_000 },
  ],
};

test("F11-CA3 • na correção cada parcela que continua volta com o id dela", () => {
  const start = planFields(noted, kept);
  expect(planOf(start, kept)).toEqual(kept);
  const [, second] = rowsOf(start, kept);
  if (!second) throw new Error("Falta a segunda parcela.");
  const cut = { ...start, ...cutRow(start, second) };
  const { part, key } = addRow(cut);
  const news: Fields = {
    ...cut,
    ...part,
    [`due-${key}-on`]: "2026-08-15",
    [`due-${key}-amount`]: "200",
  };
  expect(planOf(news, kept)?.installments).toEqual([
    { id: id(801), dueOn: "2026-06-15", amountCents: 10_000 },
    { dueOn: "2026-08-15", amountCents: 20_000 },
  ]);
  expect(errorsOf({ ...start, cut: `${id(801)},${id(802)}` }, kept)).toEqual({
    dues: "Informe pelo menos uma parcela.",
  });
});

test("F11-CA4 • a parcela nova nunca toma o número de outra que saiu do meio", () => {
  const { part } = addRow({ extra: "1,2" });
  expect(part.extra).toBe("1,2,3");
  const fields = { extra: "1,2,3" };
  const [, middle] = rowsOf(fields, null);
  if (!middle) throw new Error("Falta a parcela do meio.");
  const left = cutRow(fields, middle);
  expect(left).toEqual({ extra: "1,3" });
  expect(addRow(left).key).toBe("4");
  expect(duesOf({ "due-3-amount": "50" }, rowsOf(left, null))).toEqual(["", "50"]);
});

test("F11-CA2 • vencer antes do gasto é avisado e não é erro", () => {
  const early = { ...general, "due-1-on": "2026-06-01" };
  expect(earlyOf(early, rowsOf(early, null), day)).toEqual([{ number: 1, dueOn: "2026-06-01" }]);
  expect(planOf(early)?.installments[0]?.dueOn).toBe("2026-06-01");
  for (const dueOn of [day, "2026-06-15", "", "2026-02-30"])
    expect(earlyOf({ ...early, "due-1-on": dueOn }, rowsOf(early, null), day), dueOn).toEqual([]);
});

const gestao = { id: id(3), alias: "Gestão" };
const revision = (version: number, part: object = {}) => ({
  version,
  actor: version === 1 ? session.person : gestao,
  changedAt: "2026-06-08T19:35:00.000Z",
  reason: version === 1 ? null : "missing_data",
  day,
  operation: noted,
  state: version === 1 ? "pending" : "reviewed",
  ...part,
});
const manager = () =>
  connect(
    { ...session, role: "manager", person: gestao },
    new AbortController().signal,
    () => {},
    () => {},
  );

test("F11-CA1 • a gestão lê o plano de cada versão, e o original segue sem plano", async () => {
  serve(
    reply(200, { items: [revision(3, { expensePlan: kept })], nextCursor: "a" }),
    reply(200, { items: [revision(2, { expensePlan: kept }), revision(1)], nextCursor: null }),
  );
  const plans = await readPlans(manager(), id(701));
  expect(plans.map(({ version }) => version)).toEqual([3, 2]);
});

test("F11-CA8 • histórico com plano é recusado inteiro para a equipe", async () => {
  serve(reply(200, { items: [revision(2, { expensePlan: kept })], nextCursor: null }));
  await expect(readPlans(open().farm, id(701))).rejects.toThrow();
});

test("F11-CA9 • plano com fração de centavo ou sem parcela não chega à tela", async () => {
  for (const part of [{ amountCents: 300.5 }, { installments: [] }, { treatment: { type: "x" } }]) {
    serve(
      reply(200, {
        items: [revision(2, { expensePlan: { ...kept, ...part } })],
        nextCursor: null,
      }),
    );
    await expect(readPlans(manager(), id(701)), JSON.stringify(part)).rejects.toThrow();
  }
});

test("F11-CA3 • a versão conta a divisão, o critério e cada parcela", () => {
  const plan = planOf({ ...twice, ...split, extra: "1,2" });
  if (!plan) throw new Error("Falta o plano.");
  const told = tellPlan(plan).map(([name, lines]) => `${name}: ${lines.map(plain).join("; ")}`);
  expect(told).toEqual([
    "Valor: R$ 300",
    "Categoria: diesel",
    "Conta como: Custo de agora",
    "Divisão: Café: R$ 150; Gado: R$ 90; Leite: R$ 60",
    "Critério: horas de uso",
    "Parcelas: 1: R$ 100 em 15 de junho; 2: R$ 200 em 15 de julho",
  ]);
  expect(tellPlan(kept)).toContainEqual(["Atividade", ["Geral"]]);
});
