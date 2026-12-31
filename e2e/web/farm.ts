import { type BrowserContext, expect, type Page, type Request, type Route } from "@playwright/test";
import type { components } from "../../contrato/generated.js";
import type { StoredVault } from "../../web/cipher.js";
import { diskOf, prepare, queueKeyOf, vaultOf } from "./device.js";
import { createCollections } from "./farm-collections.js";
import { createComparisons } from "./farm-comparisons.js";
import { createDays } from "./farm-days.js";
import { createDeliveries } from "./farm-deliveries.js";
import { createEntries } from "./farm-entries.js";
import { createFinance } from "./farm-finance.js";
import { createLots } from "./farm-lots.js";
import { createMoves } from "./farm-moves.js";
import { createNotes } from "./farm-notes.js";
import { createQuotes } from "./farm-quotes.js";
import { createSales } from "./farm-sales.js";
import { createSettlements } from "./farm-settlements.js";
import { createToday } from "./farm-today.js";
import { createWeather } from "./farm-weather.js";
import { learn, patient, watch } from "./translations.js";

// API SIMULADA no limite HTTP, com dados inventados. Serve às falhas e situações que a API real
// não produz sob comando. O percurso com a API real fica em real.spec.ts.

type Schemas = components["schemas"];
type Note = Schemas["Note"];

export const id = (last: number) => `00000000-0000-4000-8000-${String(last).padStart(12, "0")}`;

export const people = {
  lia: { person: { id: id(1), alias: "Lia" }, role: "field" },
  beto: { person: { id: id(2), alias: "Beto" }, role: "field" },
  gestao: { person: { id: id(3), alias: "Gestão" }, role: "manager" },
} satisfies Record<string, Pick<Schemas["Session"], "person" | "role">>;
export type Who = keyof typeof people;

export const gate = "A porteira do pasto 3 não está fechando direito.";
export const noteId = (order: number) => id(100 + order);

/** Nota inventada. `order` identifica e `at` é a hora local de 2026, como "06-08T16:35". */
export function note(order: number, who: Who, at: string, text: string): Note {
  const occurredAt = new Date(`2026-${at}:00-03:00`);
  const receivedAt = new Date(occurredAt.getTime() + 7 * 60_000).toISOString();
  const { person: author } = people[who];
  return {
    id: noteId(order),
    version: 1,
    author,
    text,
    occurredAt: occurredAt.toISOString(),
    receivedAt,
  };
}

type Call = {
  /** Quem estava com o acesso quando o pedido chegou. */
  who: Who | null;
  path: string;
  type: string | undefined;
  key: string | undefined;
  body: string | null;
};
export type Reply = { status: number; body: object };

/**
 * Pedido que já passou pela sessão e pelo CSRF. Cada tela responde aos dela em `farm-*.ts`, com o
 * que guardou em `farm.entries`, `farm.lots`, `farm.quotes` e `farm.weather`, e devolve null para os outros.
 */
export type Ask = {
  path: string;
  body: unknown;
  role: Schemas["Session"]["role"];
  person: Schemas["Session"]["person"];
  /** Grava uma vez por chave. A mesma chave com outro corpo é conflito. Recusa não fica guardada. */
  once: (write: () => Reply) => Reply;
};
export const refuse = (status: number, code: Schemas["ApiError"]["code"]): Reply => ({
  status,
  body: { code } satisfies Schemas["ApiError"],
});

/** Palavra inteira, sem diferença de maiúscula e com o acento valendo, como o servidor compara. */
function hasWord(text: string, word: string) {
  const plain = (value: string) => value.normalize("NFC").toLocaleLowerCase("pt-BR");
  const literal = plain(word.trim()).replace(/[$()*+.?[\\\]^{|}]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, "u").test(plain(text));
}
const farmDay = (instant: string) =>
  new Date(Date.parse(instant) - 3 * 3_600_000).toISOString().slice(0, 10);

export type Farm = Awaited<ReturnType<typeof simulate>>;

/** Os pedidos da lista de destinos que chegaram ao servidor. */
export const askedPlaces = (farm: Farm) =>
  farm.calls.filter(({ path }) => path === "POST /api/options/search");

/** O aplicativo inteiro já está guardado neste aparelho e abre sem sinal. */
export const isStored = (page: Page) =>
  page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.active?.state === "activated";
  });

/**
 * A lista de destinos que o aplicativo pede sozinho, quando a pessoa abre, já chegou ao aparelho. O
 * pedido só sai depois de o aplicativo se guardar inteiro, e só isso demora com o computador
 * ocupado. Dali em diante, o pedido e a gravação têm 5 s cada um.
 */
export async function listed(page: Page, farm: Farm, tabs = 1) {
  await expect.poll(() => isStored(page), { timeout: 20_000 }).toBe(true);
  const soon = { timeout: 5_000 };
  await expect.poll(() => askedPlaces(farm).length, soon).toBeGreaterThanOrEqual(tabs);
  const mine = farm.who && people[farm.who].person.id;
  await expect
    .poll(async () => {
      const { vaults } = JSON.parse(await diskOf(page)) as { vaults: StoredVault[] };
      return vaults.some(({ person, places }) => person === mine && places !== undefined);
    }, soon)
    .toBe(true);
}

/** Os pedidos de gravar anotação que chegaram ao servidor. */
export const sent = (farm: Farm) => farm.calls.filter(({ path }) => path === "POST /api/notes");

/**
 * Um servidor por navegador. As abas do mesmo contexto dividem a sessão, como dividem o cookie.
 * O aparelho já tem a frase das pessoas em `prepared`. Vazio, ele é novo.
 */
export async function simulate(
  context: BrowserContext,
  notes: Note[] = [],
  who: Who | null = null,
  { prepared = ["lia", "beto", "gestao"] as Who[] } = {},
) {
  await patient(context);
  await watch(context);
  const receipts = new Map<string, { path: string; body: string | null; receipt: object }>();
  const calls: Call[] = [];
  const lots = createLots();
  const collections = createCollections();
  const quotes = createQuotes();
  const entries = createEntries(lots, collections, (after): Schemas["SuspectedDelivery"][] =>
    farm.deliveries.suspects(after),
  );
  const sales = createSales(lots, collections, quotes);
  const settlements = createSettlements(sales, collections, quotes);
  const finance = createFinance(entries, settlements);
  const days = createDays(entries, collections);
  const farm = {
    who,
    /** A função que o servidor dá agora a quem está com o acesso. Vazia, é a de sempre. */
    role: null as Schemas["Session"]["role"] | null,
    notes,
    calls,
    session: 1,
    device: id(9),
    secret: "segredo",
    password: "segredo",
    /** O idioma que cada conta guardou. Quem não está aqui nunca escolheu. */
    languages: {} as Partial<Record<Who, Schemas["Language"]>>,
    entries,
    finance,
    lots,
    collections,
    moves: createMoves(lots),
    days,
    today: createToday({ days, entries, finance, collections, notes }),
    quotes,
    comparisons: createComparisons(lots, quotes, collections),
    sales,
    deliveries: createDeliveries({ lots, collections, quotes, entries, sales }),
    settlements,
    weather: createWeather(),
    revisions: createNotes(notes),
    receive,
    /** Tira ou devolve o sinal deste aparelho. Os pedidos param antes do servidor. */
    async signal(on: boolean) {
      offline = !on;
      await context.setOffline(offline);
    },
  };
  let offline = false;

  /** Atende o pedido como o servidor, mesmo que a resposta não chegue à tela. */
  function receive(request: Request): Reply {
    const path = `${request.method()} ${new URL(request.url()).pathname}`;
    const headers = request.headers();
    const body = request.postData();
    const key = headers["idempotency-key"];
    calls.push({ who: farm.who, path, type: headers["content-type"], key, body });

    if (path === "POST /api/session") {
      const { identifier, password, secondFactor } = JSON.parse(body ?? "") as Schemas["Access"];
      const found = identifier in people ? (identifier as Who) : null;
      const accepted =
        password === farm.password && (found !== "gestao" || secondFactor === "123456");
      if (!found || !accepted) return refuse(401, "UNAUTHENTICATED");
      farm.who = found;
      farm.session += 1;
    }
    if (!farm.who) return refuse(401, "UNAUTHENTICATED");
    const { person, role: usual } = people[farm.who];
    const role = farm.role ?? usual;
    const csrf = `csrf-ficticio-da-sessao-numero-${farm.session}`;
    if (path.endsWith(" /api/session")) {
      const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
      const { device: deviceId } = farm;
      const queueKey = queueKeyOf(farm.who, deviceId, farm.secret);
      const session = { person, role, deviceId, expiresAt, csrf, queueKey } as const;
      return {
        status: 200,
        body: {
          ...session,
          timeZone: "America/Sao_Paulo",
          language: farm.languages[farm.who] ?? null,
        } satisfies Schemas["Session"],
      };
    }
    if (request.method() === "POST" && headers["x-csrf-token"] !== csrf)
      return refuse(403, "FORBIDDEN");

    const visible = farm.notes
      .filter(({ author }) => role === "manager" || author.id === person.id)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
    if (path === "POST /api/session/language") {
      const { language, ...more } = JSON.parse(body ?? "{}") as {
        language: Schemas["Language"];
      };
      if (!["pt-BR", "en", "es"].includes(language) || Object.keys(more).length > 0)
        return refuse(400, "INVALID_INPUT");
      farm.languages[farm.who] = language;
      return { status: 200, body: { language } };
    }
    if (path === "POST /api/session/logout") {
      farm.who = null;
      return { status: 200, body: { signedOut: true } };
    }
    if (path === "POST /api/notes/search") {
      const { limit = 20, cursor, word, day } = JSON.parse(body ?? "") as Schemas["NoteSearch"];
      // A continuação vale só para a mesma pessoa com a mesma busca.
      const search = JSON.stringify([person.id, word ?? null, day ?? null]);
      const [position = "0", ...same] = cursor?.split(" ") ?? [];
      if (limit > 50 || (word && word.length > 100) || (cursor && same.join(" ") !== search))
        return refuse(400, "INVALID_INPUT");
      const found = visible.filter(
        ({ text, occurredAt }) =>
          (!word || hasWord(text, word)) && (!day || farmDay(occurredAt) === day),
      );
      const start = Number(position);
      const end = start + limit;
      const page: Schemas["NotePage"] = {
        items: found.slice(start, end),
        nextCursor: end < found.length ? `${end} ${search}` : null,
        total: found.length,
      };
      return { status: 200, body: page };
    }
    const once: Ask["once"] = (write) => {
      if (!key) return refuse(400, "INVALID_KEY");
      const known = receipts.get(key);
      if (known && (known.body !== body || known.path !== path)) return refuse(409, "KEY_CONFLICT");
      if (known) return { status: 200, body: known.receipt };
      const written = write();
      if (written.status < 300) receipts.set(key, { path, body, receipt: written.body });
      return written;
    };
    if (path === "POST /api/notes")
      return once(() => {
        const { text, occurredAt } = JSON.parse(body ?? "") as Schemas["NoteInput"];
        const created = { id: noteId(500 + receipts.size), version: 1 };
        const receivedAt = new Date(Date.parse(occurredAt) + 7 * 60_000).toISOString();
        farm.notes.push({ ...created, author: person, text, occurredAt, receivedAt });
        return { status: 201, body: { ...created, receivedAt } satisfies Schemas["Receipt"] };
      });
    const ask: Ask = { path, body: body && JSON.parse(body), role, person, once };
    for (const part of [
      farm.deliveries,
      farm.finance,
      farm.entries,
      farm.moves,
      farm.lots,
      farm.collections,
      farm.days,
      farm.today,
      farm.quotes,
      farm.comparisons,
      farm.settlements,
      farm.sales,
      farm.weather,
      farm.revisions,
    ]) {
      const answer = part.answer(ask);
      if (answer) return answer;
    }
    const found = visible.find((item) => path === `GET /api/notes/${item.id}`);
    return found ? { status: 200, body: found } : refuse(404, "NOT_FOUND");
  }

  if (prepared.length) {
    const vaults = prepared.map((one) => vaultOf(one, people[one], farm.device));
    await prepare(context, await Promise.all(vaults));
  }
  await context.route("**/api/**", (route) => {
    if (offline) return route.abort("internetdisconnected");
    const { status, body } = receive(route.request());
    return reply(route, status, body);
  });
  return farm;
}

export function reply(route: Route, status: number, body: object) {
  // O que o servidor mandou e o que a pessoa digitou não muda com o idioma da tela.
  const context = route.request().frame().page().context();
  for (const text of [body, JSON.parse(route.request().postData() || "null")]) learn(context, text);
  return route.fulfill({ status, json: body, headers: { Date: new Date().toUTCString() } });
}

/**
 * Troca só a próxima resposta desse endereço nesta aba. O servidor não recebe o pedido.
 * A rota fica depois de usada: com `times`, o Playwright a tira com o pedido ainda a caminho, e quem passa
 * o pedido adiante com `fallback` às vezes o entrega duas vezes.
 */
export async function next(page: Page, path: string, handler: (route: Route) => Promise<void>) {
  let used = false;
  await page.route(path, (route) => {
    if (used) return route.fallback();
    used = true;
    return handler(route);
  });
}

/** O servidor atende o próximo pedido desta aba na hora. A resposta espera `arrive` ou se perde. */
export async function hold(farm: Farm, page: Page, path: string) {
  let settle = (_arrives: boolean) => {};
  const settled = new Promise<boolean>((resolve) => {
    settle = resolve;
  });
  await next(page, path, async (route) => {
    const { status, body } = farm.receive(route.request());
    await ((await settled) ? reply(route, status, body) : route.abort());
  });
  return { arrive: () => settle(true), lose: () => settle(false) };
}

/** O próximo pedido desta aba fica no caminho. O servidor só o recebe com `arrive`. */
export async function park(farm: Farm, page: Page, path: string) {
  let settle = (_arrives: boolean) => {};
  const settled = new Promise<boolean>((resolve) => {
    settle = resolve;
  });
  await next(page, path, async (route) => {
    if (!(await settled)) return route.abort();
    const { status, body } = farm.receive(route.request());
    await reply(route, status, body);
  });
  return { arrive: () => settle(true), lose: () => settle(false) };
}

export async function enter(page: Page, who: Who, password = "segredo") {
  await page.getByLabel("Identificação").fill(who);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  if (who === "gestao") await page.getByLabel("Código da gestão").fill("123 456");
  await page.getByRole("button", { name: "Entrar" }).click();
}

/** Os dois jeitos de a gestão ficar sem o acesso com a tela aberta, e onde o aplicativo para em cada um. */
export const losses: { how: string; lose: (farm: Farm) => void; lands: string }[] = [
  {
    how: "a pessoa deixou de ser da gestão",
    lose: (farm) => {
      farm.role = "field";
    },
    lands: "Esta tela é da gestão",
  },
  {
    how: "o acesso passou a ser de Lia",
    lose: (farm) => {
      farm.who = "lia";
    },
    lands: "O que vai anotar?",
  },
];
