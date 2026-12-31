import { writeFile } from "node:fs/promises";
import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import {
  type LotsPlace,
  parseRoute,
  type QuotesPlace,
  type ReviewsPlace,
  type Route,
  type SalesPlace,
} from "../../web/route.js";
import type { Sale } from "../../web/sales-api.js";
import { cancelled, cattleSale, coffeeSale, milkSale, tankSale } from "../../web/sales-testing.js";
import { bagsOut } from "./delivery-story.js";
import { type Farm, people, simulate } from "./farm.js";
import { byArroba, byHead, herd } from "./farm-comparisons-cattle.js";
import { closeDay } from "./farm-days.js";
import { milking, tank1 } from "./farm-entries.js";
import { costIn, planIn, spent } from "./farm-finance.js";
import { lots } from "./farm-lots.js";
import { near, stack } from "./farm-moves.js";
import { offerB, type QuoteInput, reference, story } from "./farm-quotes.js";
import { fillToday } from "./farm-today.js";
import { forecastAt } from "./farm-weather.js";
import { all, heading, inside, type Language, toFields, visit } from "./languages.js";
import { button, slow } from "./screen.js";
import * as settlement from "./settlement-story.js";
import { dataOn, onlyIn, put, tour } from "./translations.js";

// A gestão em inglês e em espanhol, com a API simulada: todas as telas, as confirmações, a arroba, o
// acerto que volta aos campos e o texto de gente. As situações de cada tela, nos 8 tamanhos, são as dos
// arquivos `*-screens.spec.ts`, com `IDIOMAS=en,es`. O que passa pelo banco está em
// `language-manager-real.spec.ts`.
test.describe.configure({ timeout: 180_000 });

const time = "2026-06-08T16:42:00-03:00";
const june8 = "2026-06-08";

type Start = { one?: Language; fill?: (farm: Farm) => void };
/** Abre em Conta às 16h42 de 8 de junho, já no idioma pedido. */
async function start(context: BrowserContext, page: Page, { one = "pt-BR", fill }: Start = {}) {
  await context.clock.install({ time: new Date(time) });
  const farm = await simulate(context, [], "gestao");
  farm.days.now = new Date(time).toISOString();
  farm.weather.forecast = forecastAt(new Date(time));
  if (one !== "pt-BR") farm.languages.gestao = one;
  fill?.(farm);
  await page.goto("/#/conta");
  await inside(page, "gestao", one);
  return farm;
}

const main = (page: Page) => page.getByRole("main");
const submit = (page: Page) => main(page).locator("button[type=submit]").last();
const posts = (farm: Farm, path: string | RegExp) =>
  farm.calls.filter((call) =>
    typeof path === "string" ? call.path === path : path.test(call.path),
  );
/** O que foi enviado para gravar. A busca que a tela faz sozinha ao abrir não conta. */
const writes = (farm: Farm) =>
  posts(farm, /^POST /).filter(({ path }) => !path.endsWith("/search"));
const bodies = (farm: Farm, path: string | RegExp) =>
  posts(farm, path).map(({ body }) => JSON.parse(body ?? "null"));
/** O que se lê, com espaço comum no lugar do que não quebra. */
const said = async (place: Locator) =>
  (await place.innerText())
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function lotOf(farm: Farm, id: string) {
  const lot = farm.lots.items.find((one) => one.id === id);
  if (!lot) throw new Error("Falta o lote.");
  return lot;
}
/** Doze garrotes livres e aptos, com média de 450 kg. */
const addHerd = (farm: Farm, label: string = herd.label) =>
  farm.lots.add({ ...herd, label, definition: { ...herd.definition } });

/** A tela parou de mudar: o que ela pediu ao servidor já chegou. */
async function rests(page: Page) {
  await expect(heading(page)).toBeVisible();
  let before = "";
  await expect
    .poll(
      async () => {
        const now = await main(page).innerText();
        const same = now === before;
        before = now;
        return same;
      },
      { intervals: [300] },
    )
    .toBe(true);
}

/** Uma fazenda com um item de cada tipo que a gestão abre. */
function fillAll(farm: Farm) {
  fillToday(farm);
  farm.quotes.keep(...story, byHead, byArroba);
  addHerd(farm);
  const { person } = people.lia;
  farm.entries.add(person, "06-08T10:00", { operation: milking("520.5") });
  farm.entries.add(person, "06-08T10:20", { operation: milking("520.5") });
  farm.entries.add(person, "06-07T11:00", { state: "returned", reason: "missing_data" });
  const operation = spent({ category: "ração", amountCents: 100_000 });
  const bought = farm.entries.add(person, "06-06T07:40", { operation, state: "reviewed" });
  farm.finance.plan(bought, planIn({ type: "purchase" }, [["2026-06-15", 100_000]], "ração"));
  const sales = [coffeeSale, cancelled(cattleSale, "3"), tankSale];
  const [, , , ...kept] = [...sales, ...sales.map((sale) => farm.sales.keep(sale))];
  const milk = structuredClone(milkSale);
  farm.sales.items.unshift(milk);
  farm.settlements.keep(milk, settlement.june);
  return { purchase: bought.id, sold: [...kept.map(({ id }) => id), milk.id], settled: milk };
}

type Field = "home" | "start" | "write" | "work" | "records" | "diary" | "entries" | "weather";
type Managed = Exclude<Route["screen"], Field | "account">;

/** Cada tela da gestão, por tarefa. Uma tarefa nova em web/route.ts não compila sem o endereço dela. */
function places(farm: Farm, { purchase, sold, settled }: ReturnType<typeof fillAll>) {
  const ids = farm.lots.items.map(({ id }) => id);
  const entries = farm.entries.items;
  const waiting = entries.filter(({ state }) => state === "pending");
  const milk = waiting.filter(({ operation }) => operation.kind === "milk_production");
  const lines = farm.finance.lines();
  const owed = lines.filter(({ kind }) => kind === "payable");
  const due = farm.settlements.lines.filter(({ originId }) => originId === settled.settlementId);
  const collections = farm.collections.items;
  const last = collections.at(-1)?.id;
  const each = (task: string) => ids.map((id) => `#/lotes/${id}${task}`);
  const unknown = "00000000-0000-4000-8000-000000009999";
  const at = {
    lots: {
      list: ["#/lotes"],
      new: ["#/lotes/novo"],
      read: [...each(""), `#/lotes/${unknown}`],
      balance: each("/saldo"),
      sale: each("/venda"),
      move: each("/movimento"),
      simulate: each("/simular"),
      data: each("/dados"),
    } satisfies Record<LotsPlace["task"], string[]>,
    reviews: {
      list: ["#/pendencias"],
      read: [...waiting.map(({ id }) => `#/pendencias/${id}`), `#/pendencias/${unknown}`],
      balance: milk.slice(0, 1).map(({ id }) => `#/pendencias/${id}/saldo/${tank1.id}`),
    } satisfies Record<ReviewsPlace["task"], string[]>,
    quotes: {
      list: ["#/precos"],
      reference: ["#/precos/referencia"],
      offer: ["#/precos/oferta"],
    } satisfies Record<QuotesPlace, string[]>,
    sales: {
      list: ["#/vendas"],
      read: [...sold.map((id) => `#/vendas/${id}`), `#/vendas/${unknown}`],
      confirm: [`#/vendas/nova/${lots.bags}`, `#/vendas/nova/coleta/${last}`],
      settle: sold.map((id) => `#/vendas/${id}/acerto`),
      receive: due.map(({ id }) => `#/vendas/${settled.id}/parcela/${id}`),
    } satisfies Record<SalesPlace["task"], string[]>,
  };
  return {
    today: ["#/hoje"],
    day: ["#/dia", "#/dia/2026-06-07", "#/dia/2026-06-01", "#/dia/2027-01-01"],
    lots: Object.values(at.lots).flat(),
    reviews: Object.values(at.reviews).flat(),
    quotes: Object.values(at.quotes).flat(),
    finance: [
      "#/gastos",
      "#/gastos/custos/2026-06-01/2026-06-08",
      "#/gastos/pagos/2026-06-01/2026-06-08",
      "#/gastos/vencimentos/2026-06-01/2026-06-30",
      ...[...new Set(owed.map(({ originId }) => originId))].map((id) => `#/gastos/${id}`),
      ...owed.slice(0, 2).map(({ id, originId }) => `#/gastos/${originId}/parcela/${id}`),
      `#/gastos/${purchase}`,
      `#/gastos/${purchase}/uso`,
    ],
    collections: [
      "#/coletas",
      `#/coletas/${collections[0]?.id}`,
      `#/coletas/${last}`,
      `#/coletas/${last}/simular`,
    ],
    sales: Object.values(at.sales).flat(),
    entries: ["#/lancamentos", ...entries.slice(-6).map(({ id }) => `#/lancamentos/${id}`)],
  } satisfies Record<Managed | "entries", string[]>;
}

for (const one of ["en", "es"] as const)
  for (const [part, screens] of [
    ["Hoje, dia, pendências e lançamentos", ["today", "day", "reviews", "entries"]],
    ["lotes", ["lots"]],
    ["preços, gastos, coletas e vendas", ["quotes", "finance", "collections", "sales"]],
  ] as const)
    test(`F30-CA1 e SI8 • em “${one}”, ${part}: nada de outro idioma, nenhuma chave à vista, e o idioma dos outros em lugar nenhum`, async ({
      page,
      context,
    }) => {
      let made: ReturnType<typeof fillAll> | undefined;
      const farm = await start(context, page, {
        one,
        fill: (farm) => {
          farm.languages.lia = one === "en" ? "es" : "en";
          made = fillAll(farm);
        },
      });
      if (!made) throw new Error("A fazenda ficou vazia.");
      const list = places(farm, made);
      for (const screen of screens)
        for (const hash of list[screen]) expect(parseRoute(hash).screen, hash).toBe(screen);
      await tour(
        page,
        one,
        screens.flatMap((screen) => list[screen]),
        (hash) => expect(main(page), hash).not.toContainText(/português|english|español/i),
      );
    });

/** Confere a mesma tela nos três idiomas e volta ao português. */
async function inAll(page: Page, look: (one: Language) => Promise<void>) {
  for (const one of ["en", "es", "pt-BR"] as const) {
    await put(page, one);
    await look(one);
  }
}

test("F30-CA2 • Hoje, comparação, simulação, acerto e venda têm os mesmos números, na mesma ordem, nos três idiomas", async ({
  page,
  context,
}) => {
  let made: ReturnType<typeof fillAll> | undefined;
  const farm = await start(context, page, {
    fill: (farm) => {
      made = fillAll(farm);
    },
  });
  if (!made) throw new Error("A fazenda ficou vazia.");
  const [offer = ""] = farm.quotes.items
    .filter((quote) => quote.data.kind === "offer" && quote.data.buyerAlias === "B")
    .map(({ id }) => id);
  const same = async (name: string) => {
    const before = await dataOn(page, "pt-BR", []);
    expect(before.numbers.length, name).toBeGreaterThan(3);
    await inAll(page, async (one) => {
      expect(await dataOn(page, one, []), `${name}, em “${one}”`).toEqual(before);
    });
  };
  for (const hash of ["#/hoje", `#/vendas/${made.settled.id}`, `#/vendas/${coffeeSale.id}`]) {
    await visit(page, hash);
    await rests(page);
    await same(hash);
  }
  await visit(page, `#/lotes/${lots.bags}/simular`);
  await toFields(page);
  await page.locator("#quantity").fill("20");
  await page.locator("#first").selectOption(offer);
  await submit(page).click();
  const net = page.locator("tr.net td > span:last-child > span:first-child");
  await expect(net).toHaveText(["R$ 16.500"]);
  await same("simulação");
  const told = { "pt-BR": "R$ 16.500", en: "R$ 16,500", es: "R$ 16.500" } as const;
  await inAll(page, async (one) => {
    await expect(net).toHaveText([told[one]]);
  });
});

/** Um passo que não volta atrás ou mexe com dinheiro. */
type Confirmation = {
  name: string;
  fill?: (farm: Farm) => void;
  /** Vai até a confirmação, em português. Nada foi gravado ainda. */
  reach: (page: Page, farm: Farm) => Promise<unknown>;
  place: (page: Page) => Locator;
  /** O valor e a quantidade que a confirmação precisa dizer. */
  says: Record<Language, string[]>;
};
const bags = (total: string) => ({
  "pt-BR": `${total} sacas de 60 kg`,
  en: `${total} bags of 60 kg`,
  es: `${total} sacos de 60 kg`,
});
const saying = (...parts: Record<Language, string>[]): Confirmation["says"] => ({
  "pt-BR": parts.map((part) => part["pt-BR"]),
  en: parts.map((part) => part.en),
  es: parts.map((part) => part.es),
});
const reais = (cents: number) => {
  const one = (style: Language) =>
    `R$ ${(cents / 100).toLocaleString(style === "en" ? "en-US" : "de-DE", { minimumFractionDigits: cents % 100 ? 2 : 0 })}`;
  return { "pt-BR": one("pt-BR"), en: one("en"), es: one("es") };
};
const litres = (total: string) => {
  const line = `${total} L`;
  return { "pt-BR": line, en: line, es: line };
};
const region = (id: string) => (page: Page) => page.locator(`[aria-labelledby="${id}"]`);

const confirmations: Confirmation[] = [
  {
    name: "Confirmar venda",
    fill: (farm) => void farm.quotes.keep(reference, offerB),
    reach: async (page, farm) => {
      await visit(page, `#/lotes/${lots.bags}/simular`);
      await toFields(page);
      await page.locator("#quantity").fill("20");
      await page
        .locator("#first")
        .selectOption(farm.quotes.items.find(({ data }) => data.kind === "offer")?.id ?? "");
      await submit(page).click();
      await button(page, "Vender pela oferta A").click();
      await expect(heading(page)).toHaveText("Confirmar venda");
    },
    place: main,
    says: saying(bags("20"), reais(82_500), reais(1_650_000)),
  },
  {
    name: "Cancelar venda",
    fill: (farm) => void farm.sales.keep(coffeeSale),
    reach: async (page) => {
      await visit(page, `#/vendas/${coffeeSale.id}`);
      await button(page, "Cancelar esta venda").click();
    },
    place: region("task"),
    says: saying(bags("20")),
  },
  {
    name: "Entregar café",
    fill: (farm) => void farm.sales.keep(coffeeSale),
    reach: async (page) => {
      await visit(page, `#/vendas/${coffeeSale.id}`);
      await button(page, "Registrar entrega").click();
      await bagsOut(page).fill("8");
      await button(page, "Conferir entrega").click();
      await expect(button(page, "Confirmar entrega")).toBeVisible();
    },
    place: (page) => page.locator(".sale-deliveries"),
    says: saying(bags("8"), bags("20")),
  },
  {
    name: "Tirar 520 L ao ligar um registro repetido",
    fill: (farm) => {
      farm.lots.open(lotOf(farm, tank1.id), { day: "2026-06-01", quantity: "40", unit: "litre" });
      farm.entries.add(people.beto.person, "06-08T16:10");
      farm.entries.add(people.lia.person, "06-08T16:20", { state: "reviewed" });
    },
    reach: async (page, farm) => {
      await visit(page, `#/lancamentos/${farm.entries.items[1]?.id}`);
      await button(page, "Ligar ao original").click();
      await main(page).getByRole("radio").first().check();
      await button(page, "Ligar ao original").click();
      await expect(page.getByRole("heading", { name: /^Saem 520\sL de Tanque 1$/ })).toBeVisible();
    },
    place: (page) => page.locator(".review-decision"),
    says: saying(litres("520"), litres("560")),
  },
  {
    name: "Passar 15 sacas para outro lote",
    fill: (farm) => stack(farm),
    reach: async (page) => {
      await visit(page, `#/lotes/${lots.bags}/movimento`);
      await page.getByRole("radio", { name: "Passar para outro lote", exact: true }).check();
      await page.locator("#to").selectOption(near.id);
      await page.locator("#quantity").fill("15");
      await expect(page.locator(".move-check dl")).toHaveCount(2);
    },
    place: main,
    says: saying(bags("100"), bags("10")),
  },
  {
    name: "Pagar parte de uma parcela",
    fill: (farm) => {
      const operation = spent({ category: "vacina", amountCents: 125_075 });
      const { person } = people.lia;
      const entry = farm.entries.add(person, "06-08T07:40", { operation, state: "reviewed" });
      const cost = costIn("Tudo em Leite", ["milk", 125_075]);
      farm.finance.plan(entry, planIn(cost, [[june8, 125_075]], "vacina"));
    },
    reach: async (page, farm) => {
      const due = farm.finance.lines().find(({ kind }) => kind === "payable");
      await visit(page, `#/gastos/${due?.originId}/parcela/${due?.id}`);
      await page.locator("#amount").fill("1.050,25");
      await button(page, "Conferir pagamento").click();
      await expect(button(page, "Confirmar pagamento")).toBeVisible();
    },
    place: region("conferir"),
    says: saying(reais(105_025)),
  },
];

/** A lista que o QA lê frase por frase. Cada teste escreve a sua parte. */
const report = (name: string, told: Record<Language, string>) =>
  writeFile(
    test.info().outputPath("confirmacao.md"),
    [`## ${name}`, ...all.map((one) => `- **${one}**: ${told[one]}`), ""].join("\n"),
  );

/** Lê a confirmação nos três idiomas: o valor e a quantidade aparecem escritos como em cada um. */
async function reads(
  page: Page,
  { name, place, says }: Pick<Confirmation, "name" | "place" | "says">,
) {
  const told: Record<Language, string> = { "pt-BR": "", en: "", es: "" };
  await inAll(page, async (one) => {
    await expect(place(page)).toBeVisible();
    told[one] = await said(place(page));
    for (const part of says[one]) expect(told[one], `${name}, em “${one}”`).toContain(part);
    await onlyIn(page, one, name);
  });
  await report(name, told);
}

for (const confirmation of confirmations)
  test(`F30-CA5 • ${confirmation.name}: a confirmação diz o que acontece, o valor e a quantidade nos três idiomas`, async ({
    page,
    context,
  }) => {
    const { reach, fill } = confirmation;
    const farm = await start(context, page, fill ? { fill } : {});
    await reach(page, farm);
    const sent = writes(farm).length;
    await reads(page, confirmation);
    // Trocar o idioma na frente da confirmação não confirma nada.
    expect(posts(farm, /\/(sales|cancellations|deliveries|reviews|moves|payments)$/)).toEqual([]);
    expect(writes(farm)).toHaveLength(sent);
  });

test("F30-CA5 • Fechar o dia e reabrir por um registro novo dizem o mesmo nos três idiomas", async ({
  page,
  context,
}) => {
  await start(context, page, { fill: (farm) => closeDay(farm, "2026-06-07") });
  await visit(page, "#/dia/2026-06-07");
  await rests(page);
  await reads(page, { name: "Dia fechado", place: main, says: { "pt-BR": [], en: [], es: [] } });
  await visit(page, `#/dia/${june8}`);
  await rests(page);
  await reads(page, { name: "Dia por fechar", place: main, says: { "pt-BR": [], en: [], es: [] } });
});

test("F30-CA5 • Guardar o acerto e o recebimento dizem o valor, os litros e as parcelas nos três idiomas", async ({
  page,
  context,
}) => {
  const { farm } = await settlement.prepare(context);
  await page.goto(`/${settlement.writePath}`);
  await settlement.fillMilk(page);
  await button(page, "Revisar o acerto").click();
  await expect(button(page, "Confirmar acerto")).toBeVisible();
  await reads(page, {
    name: "Guardar o acerto",
    place: region("conferir"),
    says: saying(reais(125_000), litres("495"), reais(75_000), reais(50_000)),
  });
  expect(posts(farm, /settlements$/)).toEqual([]);
  await button(page, "Confirmar acerto").click();
  await settlement.receiveLink(page).first().click();
  await settlement.payment(page, "749,50");
  await reads(page, {
    name: "Guardar o recebimento",
    place: region("conferir"),
    says: saying(reais(74_950)),
  });
  expect(posts(farm, /payments$/)).toEqual([]);
});

// Em português a unidade segue só "arroba", como antes. O critério é de quem lê em inglês ou espanhol.
const carcass = {
  en: /15\skg carcass weight/,
  es: /15\skg de canal/,
} as const;

for (const one of ["en", "es"] as const)
  test(`F30-CA8 • em “${one}”, a oferta por arroba diz os 15 kg de carcaça antes do valor, e grava os mesmos centavos`, async ({
    page,
    context,
  }) => {
    const farm = await start(context, page, { one });
    await visit(page, "#/precos/oferta");
    await page.locator('input[name="product"][value="beef"]').check();
    // Ao escolher a unidade, a arroba já vem com o que ela vale.
    const arroba = page.locator("label").filter({ hasText: /arroba/i });
    await expect(arroba).toHaveText(carcass[one]);
    await page.locator('input[name="unit"][value="arroba"]').check();
    const price = page.locator("#price");
    await expect(price).toHaveValue("");
    await expect(price).toHaveAccessibleName(carcass[one]);
    await price.fill(one === "en" ? "1,340.75" : "1.340,75");
    await page.locator("#buyer").fill("Frigorífico do norte");
    await page.locator("#category").fill("Garrotes");
    await page.locator("#quotedOn").fill(june8);
    await page.locator("#validThrough").fill("2026-06-10");
    await page.locator("#market").fill("Interior do ES");
    await page.locator("#source").fill("Telefone");
    await page.locator("#conditions").fill("Na fazenda");
    await page.locator("#due-1").fill("2026-06-10");
    await page.locator("#share-1").fill("100");
    await submit(page).click();
    await expect.poll(() => bodies(farm, "POST /api/quotes")).toHaveLength(1);
    expect(bodies(farm, "POST /api/quotes")[0].price).toEqual({
      product: "beef",
      unit: "arroba",
      unitPriceCents: 134_075,
    });
  });

for (const one of ["en", "es"] as const)
  test(`F30-CA8 • em “${one}”, simular, vender, entregar e acertar por arroba dizem os 15 kg de carcaça antes de digitar`, async ({
    page,
    context,
  }) => {
    let lot = "";
    let ids: string[] = [];
    const cattle: Sale = structuredClone(cattleSale);
    const weighed: Sale = {
      ...structuredClone(cattleSale),
      id: "00000000-0000-4000-8000-000000000960",
      state: "delivered",
      delivered: "3",
      reservedRemaining: "0",
      deliveredCarcassKg: "702",
    };
    const farm = await start(context, page, {
      one,
      fill: (farm) => {
        lot = addHerd(farm).id;
        ids = farm.quotes.keep(byArroba as QuoteInput);
        farm.sales.items.unshift(weighed, cattle);
      },
    });
    await visit(page, `#/lotes/${lot}/simular`);
    await toFields(page);
    await page.locator("#quantity").fill("12");
    await page.locator("#first").selectOption(ids[0] ?? "");
    // O rendimento é o que se digita aqui. Ele ainda está vazio.
    await expect(page.locator("#yield")).toHaveValue("");
    await expect(main(page)).toContainText(carcass[one]);
    await page.locator("#yield").fill("52");
    await submit(page).click();
    await expect(page.locator(".simulation-result")).toContainText(carcass[one]);
    await page.locator(".sale-offers button").first().click();
    await expect(page.locator(".sale-terms")).toContainText(carcass[one]);

    await visit(page, `#/vendas/${cattle.id}`);
    await expect(page.locator(".sale-terms")).toContainText(carcass[one]);
    await visit(page, `#/vendas/${weighed.id}/acerto`);
    await expect(page.locator("#amount")).toHaveValue("");
    await expect(main(page)).toContainText(carcass[one]);
    expect(posts(farm, "POST /api/sales")).toEqual([]);
  });

test("F30-CA9 • o acerto em Confira que deixa de valer na troca de idioma volta aos campos e só avança quando a gestão pede", async ({
  page,
  context,
}) => {
  const { farm } = await settlement.prepare(context);
  await page.goto(`/${settlement.writePath}`);
  await settlement.fillMilk(page);
  // Em português, “1,500” é um real e cinquenta. Em inglês seria mil e quinhentos.
  await settlement.label(page, "Valor do acerto, em reais").fill("1,500");
  await settlement.label(page, "Valor da parcela 1").fill("1,000");
  await settlement.label(page, "Valor da parcela 2").fill("0,500");
  await button(page, "Revisar o acerto").click();
  const checking = page.locator("#conferir");
  const amount = page.locator("#amount");
  await expect(checking).toBeVisible();
  await expect(region("conferir")(page)).toContainText(/R\$\s1,50/);

  await put(page, "en");
  await expect(checking).toHaveCount(0);
  await expect(amount).toBeVisible();
  const typed = await page
    .locator("main input, main select")
    .evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value));
  expect(typed).toContain("495");
  await expect(page.locator("#day")).toHaveValue(settlement.june.day);
  await expect(page.locator("#month")).toHaveValue("2026-06");
  expect(posts(farm, /settlements$/)).toEqual([]);

  // No meio da digitação o valor volta a valer, e a tela continua nos campos.
  await amount.fill("");
  await amount.pressSequentially("1,250");
  await expect(amount).toBeFocused();
  await expect(amount).toHaveValue("1,250");
  const dues = page.locator("main fieldset input:not([type=date]):not([type=radio])");
  await dues.nth(0).fill("750");
  await dues.nth(1).fill("500");
  await expect(dues.nth(1)).toBeFocused();
  await expect(checking).toHaveCount(0);
  // Nem quando o idioma volta: quem avança é a gestão.
  await put(page, "pt-BR");
  await expect(amount).toHaveValue("1.250");
  await expect(checking).toHaveCount(0);
  await expect(dues.nth(1)).toBeFocused();
  expect(posts(farm, /settlements$/)).toEqual([]);

  await submit(page).click();
  await expect(checking).toBeVisible();
  await expect(region("conferir")(page)).toContainText(/R\$\s1\.250/);
  await button(page, "Confirmar acerto").click();
  await expect(settlement.receiveLink(page)).toHaveCount(2);
  const { expectedVersion: _, ...sent } = bodies(farm, /settlements$/)[0];
  expect(posts(farm, /settlements$/)).toHaveLength(1);
  expect(sent).toEqual(settlement.june);
});

/** A ração de R$ 1.000, comprada em 8 de junho para usar depois. Vence no dia 15. */
function buyRation(farm: Farm) {
  const operation = spent({ category: "ração", amountCents: 100_000 });
  const { person } = people.lia;
  const bought = farm.entries.add(person, "06-08T07:40", { operation, state: "reviewed" });
  farm.finance.plan(bought, planIn({ type: "purchase" }, [["2026-06-15", 100_000]], "ração"));
  const due = farm.finance.lines().find(({ kind }) => kind === "payable");
  return { use: `#/gastos/${bought.id}/uso`, payment: `#/gastos/${bought.id}/parcela/${due?.id}` };
}

type Written = {
  name: string;
  open: keyof ReturnType<typeof buyRation>;
  path: RegExp;
  /** Preenche em português. “1,500” é um real e cinquenta. */
  fill: (page: Page) => Promise<unknown>;
  /** Os campos em português e, depois da troca, em inglês. */
  fields: Record<string, readonly [string, string]>;
  /** Volta a valer em inglês, letra por letra. O primeiro algarismo sozinho já valeria. */
  again: Record<string, string>;
  confirm: string;
  sent: unknown;
};
const june8Field = { "#day": [june8, june8] } as const;
const written: Written[] = [
  {
    name: "o pagamento",
    open: "payment",
    path: /payments$/,
    fill: (page) => page.locator("#amount").fill("1,500"),
    fields: { ...june8Field, "#amount": ["1,500", "1.500"] },
    again: { "#amount": "1,000" },
    confirm: "Confirmar pagamento",
    sent: { expectedVersion: 1, day: june8, amountCents: 100_000 },
  },
  {
    name: "o uso da compra",
    open: "use",
    path: /uses$/,
    async fill(page) {
      await page.locator("#amount").fill("1,500");
      await page.getByRole("radio", { name: "Dividir", exact: true }).check();
      await page.locator("#share-milk").fill("1,000");
      await page.locator("#share-coffee").fill("0,500");
      await page.locator("#criterion").fill("sacos abertos");
    },
    fields: {
      ...june8Field,
      "#amount": ["1,500", "1.500"],
      "#share-milk": ["1,000", "1.000"],
      "#share-coffee": ["0,500", "0.500"],
      "#criterion": ["sacos abertos", "sacos abertos"],
    },
    again: { "#amount": "1,000", "#share-milk": "750", "#share-coffee": "250" },
    confirm: "Confirmar uso",
    sent: {
      expectedVersion: 1,
      day: june8,
      amountCents: 100_000,
      split: {
        criterion: "sacos abertos",
        parts: [
          { activity: "coffee", amountCents: 25_000 },
          { activity: "milk", amountCents: 75_000 },
        ],
      },
    },
  },
];
for (const { name, open, path, fill, fields, again, confirm, sent } of written)
  test(`F30-CA9 • ${name} em Confira que deixa de valer na troca de idioma volta aos campos e só avança quando a gestão pede`, async ({
    page,
    context,
  }) => {
    let at = "";
    const farm = await start(context, page, {
      fill: (farm) => {
        at = buyRation(farm)[open];
      },
    });
    const checking = page.locator("#conferir");
    const holds = async (which: 0 | 1) => {
      for (const [field, values] of Object.entries(fields))
        await expect(page.locator(field), field).toHaveValue(values[which]);
    };
    await visit(page, at);
    await expect(page.locator("#amount")).toBeVisible(slow);
    await fill(page);
    await holds(0);
    await submit(page).click();
    await expect(checking).toBeVisible();
    await expect(region("conferir")(page)).toContainText(/R\$\s1,50/);

    await put(page, "en");
    await expect(checking).toHaveCount(0);
    await holds(1);
    // Pedir de novo aponta o valor que não serve, sem gravar.
    await submit(page).click();
    await expect(checking).toHaveCount(0);
    await expect(page.locator("#amount")).toBeFocused();
    await expect(page.locator("#amount")).toHaveAttribute("aria-invalid", "true");
    expect(posts(farm, path)).toEqual([]);

    // No meio da digitação o valor volta a valer, e a tela continua nos campos.
    for (const [field, value] of Object.entries(again)) {
      await page.locator(field).fill("");
      await page.locator(field).pressSequentially(value);
      await expect(page.locator(field)).toBeFocused();
      await expect(page.locator(field)).toHaveValue(value);
      await expect(checking).toHaveCount(0);
    }
    // Nem quando o idioma volta: quem avança é a gestão.
    await put(page, "pt-BR");
    await expect(page.locator("#amount")).toHaveValue("1.000");
    await expect(checking).toHaveCount(0);
    expect(posts(farm, path)).toEqual([]);

    await submit(page).click();
    await expect(checking).toBeVisible();
    await expect(region("conferir")(page)).toContainText(/R\$\s1\.000/);
    await button(page, confirm).click();
    await expect(main(page).getByRole("status").filter({ hasText: "guardado" })).toBeVisible();
    expect(bodies(farm, path)).toEqual([sent]);
  });

/** O que tem a palavra plantada, com a marca de idioma e sem ela. Não conta opção de lista nem frase da tela que cita o nome. */
const marks = (page: Page) =>
  main(page).evaluate((root) => {
    const found = { marked: new Set<string>(), bare: new Set<string>() };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const { data, parentElement } = walker.currentNode as Text;
      if (!data.includes("Ipê") || parentElement?.closest("option, summary")) continue;
      (parentElement?.closest('[lang=""]') ? found.marked : found.bare).add(data);
    }
    return { marked: [...found.marked], bare: [...found.bare] };
  });

test("F30-A3 • em Preços, na venda e na simulação, o que a pessoa escreveu leva a marca de idioma, e o texto da tela não", async ({
  page,
  context,
}) => {
  const texts = {
    market: "Praça Ipê",
    source: "Fonte Ipê",
    category: "Categoria Ipê",
    quality: "Tipo Ipê",
    conditions: "Condição Ipê",
  };
  const discount = {
    label: "Frete Ipê",
    charge: { status: "extra", amountCents: 10_000 },
  } as const;
  const offer = { ...offerB, ...texts, buyerAlias: "Comprador Ipê", discounts: [discount] };
  let ids: string[] = [];
  await start(context, page, {
    fill: (farm) => {
      // Praça e qualidade iguais às da oferta: sem isso a simulação não faz a conta.
      const stock = lotOf(farm, lots.bags);
      const definition = { ...stock.definition, quality: texts.quality };
      Object.assign(stock, { label: "Lote Ipê", market: texts.market, definition });
      const { places } = farm.entries;
      const at = places.findIndex(({ id }) => id === lots.bags);
      for (const place of places.splice(at, 1)) places.push({ ...place, label: "Lote Ipê" });
      ids = farm.quotes.keep({ ...reference, ...texts }, offer);
      const sale = structuredClone(coffeeSale);
      sale.offer.data = structuredClone(offer);
      sale.original.discountCents = 10_000;
      farm.sales.keep(sale);
      farm.sales.items.unshift(sale);
    },
  });
  // Preços diz “Descontos”. A conta da venda e a da simulação dizem “Outros descontos”.
  const system = {
    "pt-BR": /^(Outros d|D)escontos$/,
    en: /^(Other d|D)eductions$/,
    es: /^(Otros d|D)escuentos$/,
  } as const;
  const wear = async (name: string, marked: string[]) => {
    await rests(page);
    await inAll(page, async (one) => {
      const now = await marks(page);
      expect(now.marked, `${name}, em “${one}”`).toEqual(expect.arrayContaining(marked));
      expect(now.bare, `${name}, em “${one}”`).toEqual([]);
      if (!marked.includes("Frete Ipê")) return;
      const own = main(page).getByText(system[one]).first();
      await expect(own).toBeAttached();
      expect(await own.evaluate((term) => term.closest('[lang=""]') === null)).toBe(true);
    });
  };
  await visit(page, "#/precos");
  await expect(page.locator(".quote")).toHaveCount(2);
  const { category, quality, ...rest } = texts;
  const kind = `${category}, ${quality}`;
  await wear("Preços", ["Comprador Ipê", kind, ...Object.values(rest), quality, "Frete Ipê"]);
  await expect(page.locator("#buyer")).toHaveAttribute("lang", "");

  await visit(page, `#/vendas/${coffeeSale.id}`);
  await wear("Venda", ["Comprador Ipê", "Lote Ipê", "Frete Ipê"]);
  await visit(page, "#/vendas");
  await wear("Vendas", ["Comprador Ipê", "Lote Ipê"]);
  // A marca não quebra a linha do dia em duas.
  const line = page.locator(".lot-facts > .muted").first();
  const [whole, lot] = [await line.boundingBox(), await line.locator("span").boundingBox()];
  expect(lot?.height).toBeLessThan((whole?.height ?? 0) + 1);
  expect(lot?.x).toBeGreaterThan((whole?.x ?? 0) + 20);

  await visit(page, `#/lotes/${lots.bags}/simular`);
  await toFields(page);
  await page.locator("#quantity").fill("20");
  await page.locator("#reference").selectOption(ids[0] ?? "");
  await page.locator("#first").selectOption(ids[1] ?? "");
  await submit(page).click();
  await expect(page.locator(".simulation-reference")).toBeVisible();
  await wear("Simulação", ["Comprador Ipê", "Fonte Ipê · Praça Ipê · Tipo Ipê", "Frete Ipê"]);

  await visit(page, "#/precos/oferta");
  await expect(page.locator("#buyer")).toBeVisible(slow);
  for (const field of ["buyer", "category", "market", "source", "conditions", "quality"])
    await expect(page.locator(`#${field}`), field).toHaveAttribute("lang", "");
  await visit(page, "#/gastos");
  await expect(page.locator("#category")).toHaveAttribute("lang", "");
});

/** Texto de gente que parece código. Aparece como foi escrito, e nada dele é executado nem trocado. */
const code = ["<img src=x onerror=alert(1)> {n} $", "{total}"].join("");
const trap = `${code} <b>negrito</b>`;

for (const one of all)
  test(`F30-SI18 • em “${one}”, nome de lote, comprador, categoria e critério com cara de código aparecem como foram escritos`, async ({
    page,
    context,
  }) => {
    const alerts: string[] = [];
    page.on("dialog", (dialog) => {
      alerts.push(dialog.message());
      void dialog.dismiss();
    });
    let lot = "";
    let expense = "";
    await start(context, page, {
      one,
      fill: (farm) => {
        lot = addHerd(farm, trap).id;
        lotOf(farm, lots.bags).label = trap;
        const short = trap.slice(0, 80);
        farm.quotes.keep({ ...offerB, buyerAlias: short, source: short, category: short });
        const operation = spent({ category: short, amountCents: 125_075 });
        const { person } = people.lia;
        const entry = farm.entries.add(person, "06-08T07:40", { operation, state: "reviewed" });
        const cost = costIn(short, ["milk", 125_075]);
        farm.finance.plan(entry, planIn(cost, [[june8, 125_075]], short));
        expense = entry.id;
        const sale = structuredClone(coffeeSale);
        sale.offer.data.buyerAlias = short;
        farm.sales.keep(sale);
      },
    });
    for (const hash of [
      "#/lotes",
      `#/lotes/${lot}`,
      `#/lotes/${lots.bags}/movimento`,
      `#/lotes/${lots.bags}/simular`,
      "#/precos",
      "#/gastos",
      `#/gastos/${expense}`,
      `#/lancamentos/${expense}`,
      "#/vendas",
      `#/vendas/${coffeeSale.id}`,
      "#/hoje",
    ]) {
      await visit(page, hash);
      await rests(page);
      if (!/hoje|movimento/.test(hash)) await expect(main(page), hash).toContainText(code);
      await expect(page.locator('img[src="x"], main b'), hash).toHaveCount(0);
    }
    expect(alerts).toEqual([]);
  });

test("F30-CA4 e SI13 • a situação e o motivo de um registro se leem no idioma de quem abre, e a página não aceita tradução", async ({
  page,
  context,
}) => {
  const farm = await start(context, page, {
    fill: (farm) => {
      const { person } = people.lia;
      farm.entries.add(person, "06-07T11:00", { state: "returned", reason: "missing_data" });
    },
  });
  const [entry] = farm.entries.items;
  const before = structuredClone(entry);
  await visit(page, `#/lancamentos/${entry?.id}`);
  await expect(page.locator(".pill")).toBeVisible(slow);
  const pills = { "pt-BR": "Devolvido", en: "Returned", es: "Devuelto" } as const;
  await inAll(page, async (one) => {
    await expect(page.locator(".pill").first()).toContainText(pills[one]);
    await expect(page.locator("html")).toHaveAttribute("translate", "no");
    await expect(page.locator('[translate="yes"]')).toHaveCount(0);
  });
  expect(entry).toEqual(before);
});
