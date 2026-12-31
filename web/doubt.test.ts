import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type Collection, readAccepted } from "./collections-api.js";
import { blank as noQuestion, readDraft as readQuestion } from "./comparison-draft.js";
import { asOf, coffee, offerA, offerB, quote, reference } from "./comparison-testing.js";
import type { Base } from "./comparisons-api.js";
import { noDelivery, readDelivery, readLink, type Source } from "./deliveries-api.js";
import { planFields, readPlan, rowsOf } from "./expense-plan.js";
import { createForms } from "./forms.js";
import { type Language, language } from "./language.js";
import { readSale } from "./lot-sale.js";
import { type Lot, blank as noLot, readCount, readDraft as readLotDraft } from "./lots-api.js";
import { noMove, readMove } from "./moves-api.js";
import { asDraft, asTyped, readNumber, writtenMoney } from "./numbers.js";
import { readPayment } from "./payment.js";
import { readUse } from "./purchase.js";
import { blankDraft, type Draft as QuoteDraft, readDraft as readQuote } from "./quotes-api.js";
import type { WorkName } from "./route.js";
import type { Sale } from "./sales-api.js";
import { cattleSale, coffeeSale, milkSale, tankSale } from "./sales-testing.js";
import { readStatement } from "./settlement-api.js";
import { simulated } from "./simulated.js";
import { id } from "./testing.js";
import { createWorkDrafts, type Fields, isPending } from "./work-draft.js";
import { tradeFor } from "./works.js";

// F28-Q1. “1.500” em inglês leva no rascunho uma marca que ninguém vê. Aqui se prova que ela mantém a
// recusa em todos os campos de número, que não sai do aparelho e que não confunde quem compara.

const today = asOf;
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${today}T19:35:00Z`) }));
afterEach(() => {
  language.put("pt-BR");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** O que o campo guarda quando a pessoa digita em um idioma. */
const typedIn = (one: Language, text: string) => {
  const before = language.read();
  language.put(one);
  const draft = asDraft(text);
  language.put(before);
  return draft;
};
const doubtful = typedIn("en", "1.500");
const mark = doubtful.replace("1,500", "");

/** O que sairia para o servidor ou para a fila, ou nada se o formulário recusou. */
const sentBy = (result: object): unknown => {
  const key = ["work", "body", "move", "asked", "statement", "payment", "plan", "use", "opening"]
    .concat("input", "litres")
    .find((name) => name in result);
  return key ? (result as Record<string, unknown>)[key] : null;
};

const works = (form: WorkName, fields: Fields) => (name: string) => (typed: string) => {
  const trade = tradeFor(form);
  if (!trade) throw new Error(form);
  return trade.read({ day: today, ...fields, [name]: typed }, []);
};
const milkOf = works("milk", { quantity: "520", mode: "day" });
const milkOut = works("milk-out", { kind: "milk_use", quantity: "40" });
const harvest = works("harvest", { quantity: "900" });
const processing = works("processing", { used: "900", bags: "4" });
const weighing = works("weighing", { basis: "average", heads: "8", kg: "240" });
const spending = works("expense", { category: "diesel", amount: "300" });
const cattle = works("cattle", { kind: "cattle_out", heads: "3", cause: "death", reason: "death" });

const sacks: Sale = { ...coffeeSale, reservedRemaining: "2000" };
const heads: Sale = { ...cattleSale, reservedRemaining: "2000" };
const tank: Sale = { ...tankSale, reservedRemaining: "2000" };
const collected: Source = {
  entryId: id(701),
  day: today,
  quantity: "500",
  accepted: null,
  name: () => "Coleta de hoje",
};
const delivery = (sale: Sale, part: Partial<typeof noDelivery>) =>
  readDelivery({ ...noDelivery, source: "none", ...part }, sale, true, today);

const plan: Fields = {
  ...planFields({ kind: "expense", category: "diesel", amountCents: 150, activity: null }, null),
  treatment: "cost",
  where: "split",
  criterion: "horas de uso",
  "share-coffee": "1",
  "share-milk": "0,50",
  extra: "1,2",
  "due-1-on": "2026-06-15",
  "due-1-amount": "1",
  "due-2-on": "2026-07-15",
  "due-2-amount": "0,50",
};
const planned = (name: string) => (typed: string) => {
  const fields = { ...plan, [name]: typed };
  return readPlan(fields, rowsOf(fields, null));
};
const statement = (name: string) => (typed: string) => {
  const fields: Fields = {
    day: "2026-06-08",
    month: "2026-06",
    litres: "495",
    amount: "1,50",
    reason: "mismatch",
    extra: "1,2",
    "due-1-on": "2026-07-10",
    "due-1-amount": "1",
    "due-2-on": "2026-07-20",
    "due-2-amount": "0,50",
    [name]: typed,
  };
  return readStatement(fields, rowsOf(fields, null), milkSale);
};
const use = (name: string) => (typed: string) =>
  readUse(
    {
      amount: "1,50",
      day: today,
      where: "split",
      criterion: "sacos abertos",
      "share-coffee": "1",
      "share-milk": "0,50",
      [name]: typed,
    },
    { day: today },
  );

const herdDraft = {
  ...noLot,
  activity: "beef",
  label: "Pasto 1",
  category: "Garrotes",
  basis: "average",
  kg: "240",
  weighedOn: today,
  when: "now",
  quantity: { head: "2.000" },
  day: today,
} as const;
const sackDraft = {
  ...noLot,
  activity: "coffee",
  label: "Lote A",
  stage: "bag60kg",
  when: "now",
  day: today,
} as const;

const written: QuoteDraft = {
  ...blankDraft(today),
  buyer: "A",
  product: "coffee",
  price: "840",
  category: "Conilon beneficiado",
  validThrough: "2026-06-10",
  payments: [{ id: 1, dueOn: "2026-07-01", share: "100" }],
  market: "Interior do ES",
  source: "Telefone",
  conditions: "Lote A",
};
const quoted = (part: (typed: string) => Partial<QuoteDraft>) => (typed: string) =>
  readQuote("offer", { ...written, ...part(typed) });
const extra = (value: string) => ({ status: "extra", value }) as const;

const base: Base = {
  lot: coffee(),
  others: [],
  quotes: [quote(0, reference), quote(1, offerA), quote(2, offerB)],
  cut: false,
};
const steers: Lot = coffee(5, {
  definition: {
    product: "beef",
    unit: "head",
    category: "Garrotes",
    eligibleHeads: 8,
    weight: { basis: "average", kg: "240", weighedOn: "2026-05-28" },
  },
});
const byArroba = {
  ...offerB,
  price: { product: "beef", unit: "arroba", unitPriceCents: 33_000 },
} as const;
const herdBase: Base = { ...base, lot: steers, quotes: [quote(1, byArroba)] };
const simulate = (typed: string) =>
  readQuestion({ ...noQuestion, quantity: typed }, base, simulated.coffee, today);
const yielding = (typed: string) =>
  readQuestion(
    { ...noQuestion, quantity: "3", first: id(701), yield: typed },
    herdBase,
    simulated.beef,
    today,
  );
const collection = { collectedLitres: "2000" } as Collection;

type Read = (typed: string) => object;
/**
 * Todo campo de número do aplicativo, com cada formulário que o lê. `serves` é um número que serve
 * ali, para a recusa não vir de outra coisa. Sem ele, vale “1,500”, igual ao da marca, só que sem ela.
 */
const fields: Record<string, { reads: Read[]; serves?: string }> = {
  "cattle-fields.tsx heads": { reads: [cattle("heads"), weighing("heads")], serves: "1.500" },
  "coffee-fields.tsx {id}": {
    reads: [harvest("quantity"), processing("used"), processing("bags")],
  },
  "collections.tsx accepted": { reads: [(typed) => readAccepted(typed, collection)] },
  "delivery-check.tsx carcass": {
    reads: [
      (kg) => delivery(heads, { quantity: "3", kg }),
      (kg) => readLink({ kg, accepted: "" }, heads, "3"),
    ],
  },
  "delivery-check.tsx accepted": {
    reads: [
      (accepted) => delivery(tank, { source: collected, accepted }),
      (accepted) => readLink({ kg: "", accepted }, tank, "500"),
    ],
  },
  "delivery-form.tsx delivery-quantity": { reads: [(quantity) => delivery(sacks, { quantity })] },
  "expense-fields.tsx amount": { reads: [spending("amount")], serves: "1,50" },
  "expense-form.tsx amount": { reads: [planned("amount")], serves: "1,50" },
  "expense-form.tsx {`share-${center}`}": {
    reads: [planned("share-coffee"), use("share-coffee")],
    serves: "1,00",
  },
  "expense-form.tsx {`due-${row.key}-amount`}": {
    reads: [planned("due-1-amount"), statement("due-1-amount")],
    serves: "1,00",
  },
  "lot-forms.tsx quantity": {
    reads: [
      (quantity) => readCount({ quantity, day: today }, { unit: "litre" }, today),
      (typed) => readLotDraft({ ...sackDraft, quantity: { bag60kg: typed } }, today),
    ],
  },
  "lot-forms.tsx eligible": {
    reads: [(eligible) => readLotDraft({ ...herdDraft, eligible }, today)],
    serves: "1.500",
  },
  "lot-forms.tsx kg": { reads: [(kg) => readLotDraft({ ...herdDraft, kg }, today)] },
  "lot-move.tsx quantity": {
    reads: [
      (quantity) =>
        readMove(
          { ...noMove, kind: "loss", quantity, day: today, reason: "mismatch" },
          coffee(),
          null,
          today,
        ),
    ],
  },
  "lot-sale.tsx heads": {
    reads: [(heads) => readSale({ heads, reason: "mismatch", day: today }, today)],
    serves: "1.500",
  },
  "milk-fields.tsx quantity": { reads: [milkOf("quantity")] },
  "payment-form.tsx amount": {
    reads: [(amount) => readPayment({ amount, day: today })],
    serves: "1,50",
  },
  "purchase-use.tsx amount": { reads: [use("amount")], serves: "1,50" },
  "quote-form.tsx price": { reads: [quoted((price) => ({ price }))], serves: "1,50" },
  "quote-form.tsx {`share-${id}`}": {
    reads: [quoted((share) => ({ payments: [{ id: 1, dueOn: "2026-07-01", share }] }))],
    serves: "100",
  },
  "quote-form.tsx {`${name}-value`}": {
    reads: [
      quoted((typed) => ({ freight: extra(typed) })),
      quoted((typed) => ({ commission: extra(typed) })),
      quoted((typed) => ({ bonus: extra(typed) })),
    ],
    serves: "1,50",
  },
  "quote-form.tsx {`discount-${id}`}": {
    reads: [
      quoted((value) => ({
        discounts: "extra",
        discountList: [{ id: 1, label: "Funrural", value }],
      })),
    ],
    serves: "1,50",
  },
  "settlement-form.tsx amount": { reads: [statement("amount")], serves: "1,50" },
  "settlement-form.tsx litres": { reads: [statement("litres")] },
  "simulation.tsx quantity": { reads: [simulate] },
  "simulation.tsx yield": { reads: [yielding], serves: "1,50" },
  "trade-milk-out.tsx quantity": { reads: [milkOut("quantity")] },
  "trade-weighing.tsx kg": { reads: [weighing("kg")] },
};
const cases = Object.entries(fields).flatMap(([field, { reads, serves = "1,500" }]) =>
  reads.map((read, index) => [`${field}, leitura ${index + 1}`, read, serves] as const),
);

describe("F28-Q1 • a marca não sai do aparelho", () => {
  const folder = dirname(fileURLToPath(import.meta.url));
  const sources = readdirSync(folder)
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.|-testing/.test(name))
    .map((name) => [name, readFileSync(join(folder, name), "utf8")] as const);

  test("só o campo de número põe a marca, e todo campo de número está na lista daqui", () => {
    const callers = sources.filter(([, code]) => /\basDraft\b/.test(code)).map(([name]) => name);
    expect(callers).toEqual(["form.tsx", "numbers.ts"]);
    expect(sources.filter(([, code]) => /\\u2063|\u2063/.test(code)).map(([name]) => name)).toEqual(
      ["numbers.ts"],
    );
    const found = sources.flatMap(([name, code]) =>
      [...code.matchAll(/<NumberField\b[\s\S]*?\sid=(?:"([^"]+)"|(\{`[^`]+`\}|\{\w+\}))/g)].map(
        ([, plain, built]) => `${name} ${plain ?? built}`,
      ),
    );
    expect(found).toHaveLength(
      sources.flatMap(([, code]) => code.match(/<NumberField\b/g) ?? []).length,
    );
    expect(found.sort()).toEqual(Object.keys(fields).sort());
  });

  test.each(cases)("%s: recusado nos três idiomas, sem nada para enviar", (_, read, serves) => {
    expect(doubtful).toBe(`1,500${mark}`);
    expect(mark).toHaveLength(1);
    // Sem a marca o mesmo formulário passa: a recusa é dela, não de outro campo.
    expect(sentBy(read(serves))).toBeTruthy();
    for (const one of ["pt-BR", "es", "en"] as const) {
      language.put(one);
      const result = read(doubtful);
      expect(sentBy(result), one).toBeNull();
      expect(JSON.stringify(result), one).not.toContain(mark);
    }
  });

  test.each([
    [
      "rendimento que o preço não pede",
      (typed: string) =>
        readQuestion({ ...noQuestion, quantity: "3", yield: typed }, base, simulated.coffee, today),
    ],
    [
      "frete que deixou de ser por fora",
      quoted((value) => ({ freight: { status: "none", value } })),
    ],
    [
      "desconto que saiu",
      quoted((value) => ({ discounts: "none", discountList: [{ id: 1, label: "", value }] })),
    ],
    [
      "peso sem a forma de pesar",
      (kg: string) => readLotDraft({ ...herdDraft, basis: "", kg }, today),
    ],
    [
      "contagem em outra unidade",
      (typed: string) =>
        readLotDraft({ ...herdDraft, quantity: { head: "8", litre: typed } }, today),
    ],
    [
      "divisão de um gasto de uma atividade só",
      (typed: string) => {
        const one = { ...plan, where: "milk", "share-coffee": typed };
        return readPlan(one, rowsOf(one, null));
      },
    ],
    [
      "valor da parcela única",
      (typed: string) => {
        const one = { ...plan, extra: "1", "due-1-amount": typed };
        return readPlan(one, rowsOf(one, null));
      },
    ],
    [
      "quantidade de quem escolheu a saída",
      (quantity: string) => delivery(tank, { source: collected, quantity }),
    ],
  ] as [string, Read][])("%s: escrito e fora da tela, não vai junto", (_, read) => {
    const sent = sentBy(read(doubtful));
    expect(sent).toBeTruthy();
    expect(sent).toEqual(sentBy(read("")));
    expect(JSON.stringify(sent)).not.toContain(mark);
  });
});

describe("F28-Q1 • o rascunho com a marca", () => {
  const place = "#/lotes/novo";
  /** Quem tocar no que o aparelho guarda derruba o teste. */
  const lockStorage = () => {
    const touch = vi.fn((what: string) => {
      throw new Error(`O rascunho tocou em ${what}.`);
    });
    for (const name of ["localStorage", "sessionStorage", "indexedDB", "caches"])
      vi.stubGlobal(name, new Proxy({}, { get: () => touch(name), set: () => touch(name) }));
    return touch;
  };

  test("fica só na memória: resiste ao bloqueio e à troca, e o aplicativo reaberto começa vazio", async () => {
    const touch = lockStorage();
    const record = vi.fn(async () => null);
    const forms = createForms();
    const drafts = createWorkDrafts({ record });
    language.put("en");
    forms.form(place, { quantity: "" }).write(() => ({ quantity: asDraft("1.500") }));
    drafts.of("milk").write({ quantity: asDraft("1.500") });

    // Bloquear não apaga. Quem volta, em outro idioma, acha o mesmo texto e a mesma recusa.
    for (const one of ["pt-BR", "es"] as const) {
      language.put(one);
      const { quantity } = forms.form(place, { quantity: "" }).read().fields;
      const milk = drafts.of("milk").read();
      const fields = milk.stage === "saved" ? {} : milk.fields;
      expect([asTyped(quantity), asTyped(fields.quantity ?? "")]).toEqual(["1,500", "1,500"]);
      expect(readNumber(quantity, 3)).toBeNull();
      expect(
        sentBy(tradeFor("milk")?.read({ day: today, mode: "day", ...fields }, []) ?? {}),
      ).toBeNull();
      expect([forms.pending(), isPending(milk)]).toEqual([place, true]);
    }

    // Fechar e reabrir: a memória é outra. Nada foi ao disco nem à fila, então nada volta.
    expect(createForms().pending()).toBeNull();
    expect(createForms().form(place, { quantity: "" }).read().fields).toEqual({ quantity: "" });
    expect(createWorkDrafts({ record }).of("milk").read()).toMatchObject({ fields: {} });
    expect(touch).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  test("“mudou ou não mudou” em um formulário: diferente do que veio, e igual quando a pessoa volta", () => {
    const forms = createForms();
    const blank = { amount: writtenMoney(150_000) };
    const form = forms.form(place, blank);
    const type = (text: string) => form.write(() => ({ amount: asDraft(text) }));
    language.put("en");
    // Em inglês a tela mostra “1,500”. “1.500” é outra coisa, por mais que se pareça.
    expect(asTyped(form.read().fields.amount)).toBe("1,500");
    type("1.500");
    expect(forms.pending()).toBe(place);
    language.put("pt-BR");
    expect(forms.pending()).toBe(place);
    expect("payment" in readPayment({ ...form.read().fields, day: today })).toBe(false);
    // Mexer no campo tira a marca, e o valor de antes volta a ser o de antes.
    type("1.500");
    expect(form.read().fields).toEqual(blank);
    expect(forms.pending()).toBeNull();
    language.put("en");
    type("1.500");
    type("1,500");
    expect(form.read().fields).toEqual(blank);
    expect(forms.pending()).toBeNull();
  });

  test("“mudou ou não mudou” em um lançamento: o que a tela sugeriu não se confunde com a marca", () => {
    const milk = createWorkDrafts({ record: async () => null }).of("milk");
    const suggestion = { quantity: "1,5" };
    const read = () => {
      const draft = milk.read();
      return { fields: draft.stage === "saved" ? {} : draft.fields, pending: isPending(draft) };
    };
    language.put("en");
    milk.write({ quantity: asDraft("1.500") }, suggestion);
    expect(read()).toEqual({ fields: { quantity: doubtful }, pending: true });
    language.put("pt-BR");
    milk.write({ day: today });
    expect(read()).toEqual({ fields: { quantity: doubtful, day: today }, pending: true });
    milk.write({ day: "", quantity: asDraft("1,5") });
    expect(read().fields).toEqual({ day: "" });
    expect(read().pending).toBe(false);
  });
});
