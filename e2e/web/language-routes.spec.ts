import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { parseRoute, type Route, workPlace } from "../../web/route.js";
import { type Farm, note, noteId, people, simulate, type Who } from "./farm.js";
import { entryId, milking } from "./farm-entries.js";
import { spent } from "./farm-finance.js";
import { inside, type Language } from "./languages.js";
import { tour } from "./translations.js";

// Todas as telas do sistema, em inglês e em espanhol. A lista vem de web/route.ts: uma tela nova não
// compila aqui enquanto não tiver o seu endereço. As situações de cada uma, nos 8 tamanhos, são as dos
// arquivos `*-screens.spec.ts`, com `IDIOMAS=en,es`.
test.describe.configure({ timeout: 120_000 });

type Screens = Partial<Record<Route["screen"], readonly string[]>>;

/** As telas de quem trabalha no campo. */
const field = {
  home: ["#/"],
  start: ["#/anotar"],
  write: ["#/anotar/livre"],
  work: Object.values(workPlace),
  records: ["#/registros"],
  diary: ["#/diario", `#/diario/${noteId(1)}`, `#/diario/${noteId(99)}`],
  entries: [
    "#/lancamentos",
    ...[1, 2, 3, 4, 99].map((order) => `#/lancamentos/${entryId(order)}` as const),
  ],
  weather: ["#/tempo"],
  account: ["#/conta"],
} as const satisfies Screens;

/** Só da gestão. A equipe vê que a tela não é dela. */
const manager = {
  today: ["#/hoje"],
  day: ["#/dia"],
  lots: ["#/lotes"],
  reviews: ["#/pendencias"],
  quotes: ["#/precos"],
  finance: ["#/gastos"],
  collections: ["#/coletas"],
  sales: ["#/vendas"],
} as const satisfies Record<Exclude<Route["screen"], keyof typeof field>, readonly string[]>;

function fill({ notes, entries }: Farm) {
  notes.push(note(1, "lia", "06-08T09:10", "Consertar a porteira do pasto 3."));
  const { person } = people.lia;
  entries.add(person, "06-08T10:00", { operation: milking("520.5") });
  entries.add(person, "06-07T11:00", { state: "returned", reason: "missing_data" });
  entries.add(person, "06-06T15:00", { state: "reviewed", operation: spent() });
  // Devolvida pela gestão e corrigida por Lia: o histórico tem três linhas, com antes e depois.
  const fixed = entries.add(person, "06-05T07:30", { state: "returned", reason: "missing_data" });
  entries.change(fixed, person, { state: "pending", reason: null, operation: milking("510") });
}

async function start(context: BrowserContext, page: Page, who: Who, one: Language) {
  await context.clock.install({ time: new Date("2026-06-08T16:35:00-03:00") });
  const farm = await simulate(context, [], who);
  farm.languages[who] = one;
  fill(farm);
  await page.goto("/#/conta");
  await inside(page, who, one);
}

/** Quantas linhas o histórico de cada lançamento tem: a chegada, a decisão e a correção. */
const historyOf: Record<string, number> = {
  [entryId(1)]: 1,
  [entryId(2)]: 2,
  [entryId(3)]: 2,
  [entryId(4)]: 3,
};

for (const one of ["en", "es"] as const)
  test(`F29-CA1 • em “${one}”, cada tela da equipe, da lista de web/route.ts, não tem texto de outro idioma nem chave à vista`, async ({
    page,
    context,
  }) => {
    await start(context, page, "lia", one);
    const list = Object.entries({ ...field, ...manager });
    for (const [screen, places] of list)
      for (const hash of places) expect(parseRoute(hash).screen, hash).toBe(screen);
    await tour(
      page,
      one,
      list.flatMap(([, places]) => places),
      // O detalhe e o histórico dele estão na tela quando ela é lida.
      async (hash) => {
        const lines = historyOf[hash.replace("#/lancamentos/", "")];
        if (lines === undefined) return;
        await expect(page.locator("article.pane dl.dates"), hash).toBeVisible();
        await expect(page.locator(".review-history li"), hash).toHaveCount(lines);
      },
    );
  });
