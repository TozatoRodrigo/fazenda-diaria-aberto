import type { components, operations } from "../../contrato/generated.js";
import { type Ask, id, type Reply, refuse } from "./farm.js";

type Schemas = components["schemas"];
type Quote = Schemas["Quote"];
export type QuoteInput = Schemas["QuoteInput"];
export type Offer = Extract<QuoteInput, { kind: "offer" }>;
type Reference = Exclude<QuoteInput, Offer>;
type Search = operations["searchQuotes"]["requestBody"]["content"]["application/json"];

/** A história dos preços: 8 de junho, 16h35 na fazenda. Tudo aqui é inventado. */
export const now = "2026-06-08T16:35:00-03:00";

const coffee = {
  market: "Interior do ES",
  quotedOn: "2026-06-08",
  validThrough: "2026-06-10",
  category: "Conilon beneficiado",
  conditions: "Lote A, mesma qualidade",
  quality: "Tipo A",
} as const;
const bag = (unitPriceCents: number) =>
  ({ product: "coffee", unit: "bag60kg", unitPriceCents }) as const;

/** R$ 830 por saca de 60 kg, publicado em 08/06. */
export const reference: Reference = {
  ...coffee,
  kind: "reference",
  source: "Referência fictícia ES",
  validThrough: "2026-06-08",
  price: bag(83_000),
};
/** Paga 60% e 40%, com frete e comissão por fora. */
export const offerA: Offer = {
  ...coffee,
  kind: "offer",
  source: "Telefone",
  buyerAlias: "A",
  price: bag(84_000),
  paymentSchedule: [
    { dueOn: "2026-07-08", shareBps: 6000 },
    { dueOn: "2026-08-07", shareBps: 4000 },
  ],
  freight: { status: "extra", amountCents: 160_000 },
  commission: { status: "extra", rateBps: 100 },
  bonusCents: 0,
  bonusStatus: "none",
  discounts: [],
};
/** Paga menos, à vista e sem nada por fora. */
export const offerB: Offer = {
  ...offerA,
  source: "Visita à fazenda",
  buyerAlias: "B",
  price: bag(82_500),
  paymentSchedule: [{ dueOn: "2026-06-10", shareBps: 10_000 }],
  freight: { status: "none" },
  commission: { status: "none" },
};
/** Vencida. O apelido começa com a mesma letra do comprador A. */
export const expired: Offer = {
  ...offerB,
  buyerAlias: "Antônio",
  quotedOn: "2026-06-03",
  validThrough: "2026-06-05",
  price: bag(83_800),
  paymentSchedule: [{ dueOn: "2026-06-20", shareBps: 10_000 }],
};
/** Ainda vale, mas o comprador B já fez outra depois. */
export const followed: Offer = { ...offerB, quotedOn: "2026-06-06", price: bag(82_000) };
export const future: Offer = {
  ...offerB,
  buyerAlias: "C",
  quotedOn: "2026-06-15",
  validThrough: "2026-06-30",
  price: bag(86_000),
  paymentSchedule: [
    { dueOn: "2026-07-15", shareBps: 3333 },
    { dueOn: "2026-08-15", shareBps: 3333 },
    { dueOn: "2026-09-15", shareBps: 3334 },
  ],
};
/** Tem as quatro respostas: incluído, nenhum, por fora e não informado. */
export const unverified: Offer = {
  ...offerB,
  buyerAlias: "Laticínio da serra",
  validThrough: null,
  category: "Leite resfriado",
  conditions: "Tanque próprio, coleta a cada dois dias",
  quality: "Análise de maio",
  price: { product: "milk", unit: "litre", unitPriceCents: 285 },
  freight: { status: "included" },
  commission: { status: "none" },
  bonusCents: null,
  bonusStatus: "unknown",
  discounts: [{ label: "Análise do leite", charge: { status: "extra", amountCents: 4500 } }],
};
/** De outro dia, ainda valendo e sem outra depois. */
export const earlier: Reference = {
  kind: "reference",
  source: "Boletim fictício",
  market: "Norte do ES",
  quotedOn: "2026-06-05",
  validThrough: "2026-06-12",
  category: "Boi gordo",
  conditions: "À vista, na fazenda",
  price: { product: "beef", unit: "arroba", unitPriceCents: 33_050 },
};
export const story = [reference, offerA, offerB, expired, followed, future, unverified, earlier];

/** Mais de uma página, três propostas por dia. Só as de 8 de junho valem. */
export const many = Array.from({ length: 23 }, (_, index): Offer => {
  const day = String(8 - Math.floor(index / 3)).padStart(2, "0");
  const on = `2026-06-${day}`;
  return {
    ...offerB,
    buyerAlias: `Cafeeira ${index + 1}`,
    quotedOn: on,
    validThrough: on,
    price: bag(82_000 + index * 100),
  };
});

const units: Record<string, string[]> = {
  coffee: ["bag60kg"],
  beef: ["head", "kgLive", "arroba"],
  milk: ["litre"],
};
const onlyInOffer = [
  "buyerAlias",
  "paymentSchedule",
  "freight",
  "commission",
  "bonusCents",
  "discounts",
];

/** O formato que o contrato pede e que os testes desta fatia podem quebrar. A unidade é regra, à parte. */
function accepts(input: QuoteInput) {
  const { source, market, category, conditions, price, quotedOn, validThrough } = input;
  const offer = input.kind === "offer";
  return (
    [source, market, category, conditions].every((text) => text.trim()) &&
    price.unitPriceCents > 0 &&
    (validThrough === null || validThrough >= quotedOn) &&
    onlyInOffer.every((name) => name in input === offer) &&
    (!offer ||
      (input.paymentSchedule.reduce((sum, { shareBps }) => sum + shareBps, 0) === 10_000 &&
        input.paymentSchedule.every(({ dueOn }) => dueOn >= quotedOn)))
  );
}

export const farmDay = (instant: string) =>
  new Date(Date.parse(instant) - 3 * 3_600_000).toISOString().slice(0, 10);
const plain = (alias: string) => alias.trim().toLocaleLowerCase("pt-BR");

/** Preços e ofertas no servidor de mentira. Começa vazio. A hora dele é a da história. */
export function createQuotes() {
  const quotes = {
    now,
    items: [] as Pick<Quote, "id" | "data" | "consultedAt">[],
    /** Guarda preços como se já tivessem chegado antes do teste. */
    keep(...inputs: QuoteInput[]) {
      return inputs.map((data) => {
        const { consultedAt = new Date(quotes.now).toISOString() } = data;
        const kept = { id: id(700 + quotes.items.length), data, consultedAt };
        quotes.items.push(kept);
        return kept.id;
      });
    },
    answer({ path, body, role, once }: Ask): Reply | null {
      if (path !== "POST /api/quotes" && path !== "POST /api/quotes/search") return null;
      if (role !== "manager") return refuse(403, "FORBIDDEN");
      if (path === "POST /api/quotes/search") return search(body as Search);
      return once(() => {
        const input = body as QuoteInput;
        if (!accepts(input)) return refuse(400, "INVALID_INPUT");
        const { product, unit } = input.price;
        if (!units[product]?.includes(unit)) return refuse(422, "INCOMPATIBLE_UNIT");
        // A comparação é por dia da fazenda. Minutos de diferença no relógio não recusam.
        const { consultedAt } = input;
        if (consultedAt && farmDay(consultedAt) > farmDay(quotes.now))
          return refuse(422, "FUTURE_DAY");
        const [created = ""] = quotes.keep(input);
        const receivedAt = new Date(quotes.now).toISOString();
        const receipt: Schemas["Receipt"] = { id: created, version: 1, receivedAt };
        return { status: 201, body: receipt };
      });
    },
  };

  function stateOf({ quotedOn, validThrough }: QuoteInput): Quote["state"] {
    const today = farmDay(quotes.now);
    if (validThrough === null) return "unverified";
    return quotedOn > today ? "future" : validThrough < today ? "expired" : "valid";
  }

  function search({ from, to, limit = 20, cursor, product, buyerAlias }: Search): Reply {
    // A continuação vale só para a mesma consulta.
    const same = JSON.stringify([from, to, product, buyerAlias]);
    const [position = "0", ...rest] = cursor?.split(" ") ?? [];
    if (to < from || limit > 50 || (cursor && rest.join(" ") !== same))
      return refuse(400, "INVALID_INPUT");
    const found = quotes.items
      .filter(({ data }) => from <= data.quotedOn && data.quotedOn <= to)
      .filter(({ data }) => !product || data.price.product === product)
      .filter(
        ({ data }) =>
          !buyerAlias || (data.kind === "offer" && plain(data.buyerAlias) === plain(buyerAlias)),
      )
      .sort((a, b) => b.data.quotedOn.localeCompare(a.data.quotedOn) || b.id.localeCompare(a.id));
    const end = Number(position) + limit;
    const page: Schemas["QuotePage"] = {
      items: found
        .slice(Number(position), end)
        .map((item) => ({ ...item, state: stateOf(item.data) })),
      nextCursor: end < found.length ? `${end} ${same}` : null,
      asOf: new Date(quotes.now).toISOString(),
    };
    return { status: 200, body: page };
  }
  return quotes;
}
