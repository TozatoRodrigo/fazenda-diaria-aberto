import type { components } from "../contrato/generated.js";
import {
  type Farm,
  isDay,
  isId,
  isInstant,
  isPerson,
  isReceipt,
  isRecord,
  isWhole,
  type Receipt,
  refusalOf,
} from "./api.js";
import { always, isCollection, pageOf, readAccepted, thousandths } from "./collections-api.js";
import { words } from "./deliveries-api.text.js";
import type { RecordEntry } from "./entries-api.js";
import type { FormsControl, Held } from "./forms.js";
import type { Say } from "./language.js";
import { createPages, type Page, type Wrong, wrongDay } from "./lots-api.js";
import { isPositive, isQuantity, measure, readNumber } from "./numbers.js";
import { type Decision, readDayEntries } from "./review-api.js";
import { type EndReason, isCollected, isDecided, isSale, type Sale } from "./sales-api.js";
import { atHour, dayKey, nameDay } from "./time.js";
import { tradeOf } from "./works.js";

// Entregas de uma venda: o que saiu, o que ainda falta e o encerramento do que não vai sair. Tudo aqui é só da
// gestão. O restante e as baixas são contas do servidor. A tela só mostra e só devolve o que viu.

type Schemas = components["schemas"];
export type Delivery = Schemas["Delivery"];
export type DeliveryRecord = Schemas["DeliveryRecord"];
type Asking = Pick<Farm, "post">;

const units = { coffee: "bag60kg", beef: "head", milk: "litre" } as const;
/** Em que a venda conta o que entrega. */
export const unitOf = ({ subject }: Pick<Sale, "subject">): Delivery["unit"] =>
  units[subject.product];

// Conferência das respostas

const isMaybe = (value: unknown, is: (value: unknown) => boolean) => value === null || is(value);

export const isDelivery = (value: unknown): value is DeliveryRecord =>
  isRecord(value) &&
  isId(value.id) &&
  isDay(value.day) &&
  isInstant(value.receivedAt) &&
  isMaybe(value.entryId, isId) &&
  isMaybe(value.collectionId, isId) &&
  Object.values<unknown>(units).includes(value.unit) &&
  isPositive(value.quantity) &&
  // Peso de carcaça é do gado. Aceite é do leite.
  isMaybe(value.carcassKg, (kg) => value.unit === "head" && isPositive(kg)) &&
  isMaybe(value.acceptedLitres, (litres) => value.unit === "litre" && isQuantity(litres)) &&
  (!("distinctConfirmation" in value) ||
    (value.unit === "head" &&
      isRecord(value.distinctConfirmation) &&
      isPerson(value.distinctConfirmation.actor) &&
      isInstant(value.distinctConfirmation.at))) &&
  isQuantity(value.reservedRemaining);

// Pedidos

export type DeliveryPage = Page<DeliveryRecord> & { saleVersion: number };
export const searchDeliveries = (farm: Asking, sale: string, limit: number, cursor?: string) =>
  farm.post(
    `/api/sales/${sale}/deliveries/search`,
    { limit, ...(cursor && { cursor }) },
    (value): value is DeliveryPage =>
      isRecord(value) && isWhole(value.saleVersion, 1) && pageOf(limit, cursor, isDelivery)(value),
  );

type Reading = {
  /** A versão da venda na primeira parte da lista. */
  opened: (saleVersion: number) => void;
  /** A venda mudou entre uma parte e outra. O que já veio não combina com o que falta. */
  moved: () => void;
};
/** As entregas em partes, todas da mesma versão da venda. */
export function deliveryPages(farm: Asking, sale: string, { opened, moved }: Reading) {
  let version = 0;
  return createPages(async (limit, cursor) => {
    const page = await searchDeliveries(farm, sale, limit, cursor).catch((error: unknown) => {
      if (cursor && refusalOf(error) === "VERSION_CONFLICT") moved();
      throw error;
    });
    if (!cursor) {
      version = page.saleVersion;
      opened(version);
    } else if (page.saleVersion !== version) {
      moved();
      return { items: [], nextCursor: null };
    }
    return page;
  });
}

/** O recibo é da entrega, que é nova. A venda se relê. */
export const deliver = (farm: Asking, sale: string, delivery: Delivery, key: string) =>
  farm.post(`/api/sales/${sale}/deliveries`, delivery, isReceipt, key);

/** O servidor sabe quanto falta, quem pede e que horas são. Vão só a versão vista e o motivo. */
export const closeSale = (
  farm: Asking,
  { id, version }: Pick<Sale, "id" | "version">,
  reason: EndReason,
  key: string,
) =>
  farm.post(
    `/api/sales/${id}/closures`,
    { expectedVersion: version, reason },
    (value): value is Receipt => isReceipt(value) && value.id === id && value.version > version,
    key,
  );

async function all<T>(ask: (cursor?: string) => Promise<Page<T>>) {
  const found: T[] = [];
  let cursor: string | undefined;
  do {
    const page: Page<T> = await ask(cursor);
    found.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return found;
}

/** Ainda há o que entregar, e a venda aceita. */
export const isOpen = ({ ended, reservedRemaining }: Sale) =>
  ended === null && isPositive(reservedRemaining);

/** As vendas de um lote que ainda esperam entrega. */
export async function readOpenSales(farm: Asking, lotId: string) {
  const sales = await all((cursor) =>
    farm.post(
      "/api/sales/search",
      { ...always, lotId, limit: 50, ...(cursor && { cursor }) },
      pageOf(50, cursor, isSale),
    ),
  );
  return sales.filter(
    (sale) => isOpen(sale) && "lotId" in sale.subject && sale.subject.lotId === lotId,
  );
}

/** Uma saída já conferida, que baixou o lote e pode ser desta venda. */
export type Source = {
  entryId: string;
  day: string;
  quantity: string;
  /** O que o laticínio já respondeu. No gado, sempre vazio. */
  accepted: string | null;
  name: Say;
};
/** `none` diz que a entrega ainda não foi anotada em lugar nenhum. */
export type Chosen = Source | "none";

/** As coletas conferidas deste tanque que nenhuma venda tem, do dia da venda em diante. */
async function readCollections(farm: Asking, { day }: Sale, lotId: string): Promise<Source[]> {
  const collections = await all((cursor) =>
    farm.post(
      "/api/collections/search",
      { from: day, to: always.to, lotId, limit: 50, ...(cursor && { cursor }) },
      pageOf(50, cursor, isCollection),
    ),
  );
  return collections
    .filter((one) => one.saleId === null && one.lotId === lotId && one.day >= day)
    .map(({ originId, day, collectedLitres, acceptedLitres }) => ({
      entryId: originId,
      day,
      quantity: collectedLitres,
      accepted: acceptedLitres,
      name: () => {
        const litres = measure(collectedLitres, "litre");
        return acceptedLitres === null
          ? words().collected(litres, nameDay(day))
          : words().collectedAccepted(litres, nameDay(day), measure(acceptedLitres, "litre"));
      },
    }));
}

/** Quanto um registro tira de um lote, se é uma saída que serve de entrega. */
export function exitOf({ operation }: Pick<RecordEntry, "operation">) {
  if (operation.kind !== "cattle_out" && operation.kind !== "milk_collection") return null;
  const [effect] = tradeOf(operation).effects(operation);
  return effect ? { lot: effect.lot, quantity: effect.quantity } : null;
}

/** As saídas de gado conferidas neste dia, neste lote. */
async function readExits(farm: Farm, day: string, lotId: string): Promise<Source[]> {
  const entries = await readDayEntries(farm, day, "reviewed");
  return entries.flatMap((entry) => {
    const exit = entry.operation.kind === "cattle_out" ? exitOf(entry) : null;
    if (exit?.lot !== lotId) return [];
    const { alias } = entry.author;
    const name = () =>
      words().gone(measure(exit.quantity, "head"), alias, atHour(entry.occurredAt));
    return [{ entryId: entry.id, day, quantity: exit.quantity, accepted: null, name }];
  });
}

/** De onde a entrega pode vir. O café não tem registro de saída, e o leite só sai por uma coleta. */
export async function readSources(farm: Farm, sale: Sale, day: string): Promise<Source[]> {
  if (isCollected(sale.subject) || !("lotId" in sale.subject)) return [];
  const { lotId, product } = sale.subject;
  if (product === "milk") return readCollections(farm, sale, lotId);
  return product === "beef" && !wrongDelivered(day, sale, dayKey())
    ? readExits(farm, day, lotId)
    : [];
}

// O que a pessoa escreve

export type DeliveryDraft = {
  quantity: string;
  /** Vazio, é hoje. */
  day: string | null;
  kg: string;
  accepted: string;
  source: Chosen | null;
  /** O pedido inteiro, como a pessoa está conferindo. Sem ele, ela ainda está nos campos. */
  body: Delivery | null;
};
export const noDelivery: DeliveryDraft = {
  quantity: "",
  day: null,
  kg: "",
  accepted: "",
  source: null,
  body: null,
};
export type DeliveryField = "quantity" | "day" | "kg" | "accepted" | "source";

/** A aprovação que liga a saída anotada a uma venda. */
export type LinkDraft = {
  sale: string | null;
  kg: string;
  accepted: string;
  /** A pessoa já disse que não é repetido. */
  distinct: boolean;
  body: LinkedDelivery | null;
};
export type LinkedDelivery = NonNullable<Extract<Decision, { decision: "approve" }>["delivery"]>;
export const noLink: LinkDraft = { sale: null, kg: "", accepted: "", distinct: false, body: null };

/**
 * Um formulário de dois passos: os campos e, com `body`, a conferência do que não se desfaz. O pedido e a chave
 * esperam na memória da aba. Repetir depois de ficar sem resposta manda o mesmo pedido.
 */
export function createSteps<T extends { body: object | null }>(
  forms: FormsControl,
  place: string,
  blank: T,
) {
  const form = forms.form(place, blank);
  /** Muda o que foi escrito e volta aos campos. O pedido recusado acabou, com a chave dele. */
  function edit(part: Partial<T> = {}) {
    const { busy, key, refusal } = form.read();
    if (busy) return;
    if (isDecided(refusal)) form.settle(key, null);
    form.write((before) => ({ ...before, body: null, ...part }));
  }
  return {
    ...form,
    edit,
    /** Com o pedido a caminho, tudo espera no lugar quem volta. */
    leave() {
      const { busy, refusal } = form.read();
      if (busy) return;
      if (isDecided(refusal)) edit();
      form.leave();
    },
    /** A pessoa desistiu, ou já está gravado. */
    drop() {
      const { busy, key } = form.read();
      if (busy) return;
      form.settle(key, null);
      form.leave();
    },
  };
}

/** Um envio saiu e o servidor ainda não disse se gravou. */
export const isUnsure = ({ fields, key, refusal, done }: Held<{ body: object | null }>) =>
  fields.body !== null && key !== "" && !done && !isDecided(refusal);

export const exceeds = (one: string, other: string) => thousandths(one) > thousandths(other);

/** O preço por arroba só fecha com a carcaça pesada. */
export const needsWeight = ({ offer }: Pick<Sale, "offer">) => offer.data.price.unit === "arroba";

const wrongDelivered = (day: string, sale: Pick<Sale, "day">, today: string): Say | undefined =>
  wrongDay(day, "delivery", today) ??
  (day < sale.day ? () => words().beforeSale(nameDay(sale.day)) : undefined);

function wrongQuantity(typed: string, unit: Delivery["unit"], remaining: string): Say | undefined {
  const quantity = readNumber(typed, unit === "head" ? 0 : 3);
  if (!typed.trim()) return () => words().noQuantity;
  if (!quantity || !isPositive(quantity))
    return () => (unit === "head" ? words().whole : words().onlyNumber);
  return exceeds(quantity, remaining) ? () => words().tooMuch(measure(remaining, unit)) : undefined;
}

function wrongWeight(typed: string, needed: boolean): Say | undefined {
  if (!typed.trim()) return needed ? () => words().needsWeight : undefined;
  return isPositive(readNumber(typed, 3)) ? undefined : () => words().weight;
}

/** Os extras de cada produto. No gado, a carcaça. No leite sem resposta, o aceite, se já se sabe. */
function readExtras(
  { kg, accepted }: Pick<DeliveryDraft, "kg" | "accepted">,
  sale: Sale,
  collected: string | null,
) {
  const wrong: Wrong<"kg" | "accepted"> = {};
  const found: Pick<Delivery, "carcassKg" | "acceptedLitres"> = {};
  if (unitOf(sale) === "head") {
    const refused = wrongWeight(kg, needsWeight(sale));
    const weight = readNumber(kg, 3);
    if (refused) wrong.kg = refused;
    else if (weight) found.carcassKg = weight;
  }
  if (collected !== null && accepted.trim()) {
    const read = readAccepted(accepted, { collectedLitres: collected });
    if ("wrong" in read) wrong.accepted = read.wrong;
    else found.acceptedLitres = read.litres;
  }
  return { wrong, found };
}

/** Lê a entrega pela venda. `asks` diz que há de onde escolher. Com qualquer erro, nada segue. */
export function readDelivery(
  draft: DeliveryDraft,
  sale: Sale,
  asks: boolean,
  today = dayKey(),
): { body: Delivery } | { wrong: Wrong<DeliveryField> } {
  const unit = unitOf(sale);
  const { source, day: typed } = draft;
  const linked = source === "none" ? null : source;
  const day = linked?.day ?? typed ?? today;
  const { wrong: extras, found } = readExtras(
    draft,
    sale,
    unit === "litre" && linked?.accepted === null ? linked.quantity : null,
  );
  const wrong: Wrong<DeliveryField> = { ...extras };
  const note = (field: DeliveryField, error: Say | undefined) => {
    if (error) wrong[field] = error;
  };
  if (asks && !source)
    note("source", () => (unit === "litre" ? words().whichCollection : words().whichExit));
  if (linked && exceeds(linked.quantity, sale.reservedRemaining))
    note("source", () => words().exitTooBig(measure(sale.reservedRemaining, unit)));
  if (!linked) {
    note("quantity", wrongQuantity(draft.quantity, unit, sale.reservedRemaining));
    note("day", wrongDelivered(day, sale, today));
  }
  const quantity = linked?.quantity ?? readNumber(draft.quantity, 3);
  if (Object.keys(wrong).length > 0 || !quantity) return { wrong };
  return {
    body: {
      expectedVersion: sale.version,
      day,
      quantity,
      unit,
      ...(linked && { entryId: linked.entryId }),
      ...found,
    },
  };
}

/** Lê o que falta para a saída anotada virar entrega. Quantidade e dia são os do registro. */
export function readLink(
  draft: Pick<LinkDraft, "kg" | "accepted">,
  sale: Sale,
  quantity: string,
): { body: LinkedDelivery } | { wrong: Wrong<"kg" | "accepted"> } {
  const { wrong, found } = readExtras(draft, sale, unitOf(sale) === "litre" ? quantity : null);
  if (Object.keys(wrong).length > 0) return { wrong };
  return { body: { saleId: sale.id, expectedSaleVersion: sale.version, ...found } };
}

/** Por que uma saída anotada não cabe nesta venda, ou nada se cabe. */
export function whyNotLinked(sale: Sale, { day, quantity }: { day: string; quantity: string }) {
  const left = sale.reservedRemaining;
  if (exceeds(quantity, left)) return words().exitTooBig(measure(left, unitOf(sale)));
  if (day < sale.day) return words().exitTooOld;
  return null;
}

/** Só se encerra o resto de uma venda que já teve entrega. Sem nenhuma, vale o cancelamento. */
export const canClose = (sale: Sale) => isOpen(sale) && isPositive(sale.delivered);

// Palavras

type Checked = Pick<Delivery, "day" | "quantity" | "unit" | "carcassKg">;
/** O que se confere antes do que não se desfaz. `accepted` é a resposta do laticínio, se já há. */
export const factsOf = (
  { day, quantity, unit, carcassKg }: Checked,
  accepted: string | null,
  remaining: string,
): (readonly [name: string, text: string])[] => {
  const t = words();
  return [
    [t.quantity, measure(quantity, unit)],
    [t.day, nameDay(day)],
    ...(unit === "head"
      ? [[t.carcass, carcassKg ? measure(carcassKg, "kgHarvest") : t.noCarcass] as const]
      : []),
    ...(unit === "litre"
      ? [[t.accepted, accepted === null ? t.noAnswer : measure(accepted, "litre")] as const]
      : []),
    [t.left, measure(remaining, unit)],
  ];
};
