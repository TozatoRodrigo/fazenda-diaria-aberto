import type { components } from "../contrato/generated.js";
import {
  type Farm,
  isDay,
  isId,
  isInstant,
  isReceipt,
  isRecord,
  isText,
  isWhole,
  type Problem,
  problemOf,
} from "./api.js";
import type { Say } from "./language.js";
import { words } from "./lots-api.text.js";
import { countPoints } from "./note.js";
import { type AnyUnit, amount, isQuantity, measure, readNumber } from "./numbers.js";
import { createStore } from "./store.js";
import { dayKey } from "./time.js";

// Lotes: o que o servidor diz, o que a pessoa escreve e as palavras que a tela usa.

type Schemas = components["schemas"];
export type Lot = Schemas["Lot"];
export type Opening = Schemas["Opening"];
export type StockLine = Schemas["StockLine"];
export type Activity = Schemas["Activity"];
export type LotUnit = Schemas["StockUnit"];
type Definition = Schemas["LotDefinition"];
type Weight = Schemas["Weight"];
export type Page<T> = { items: T[]; nextCursor: string | null };

/** O contrato pede o período do histórico. A tela quer o histórico inteiro. */
const firstDay = "1900-01-01";
const lastDay = "9999-12-31";

// Conferência das respostas

/** Diz se o valor é uma destas palavras. A lista tem de trazer todas as do contrato. */
export const among =
  <T extends string>(words: Record<T, unknown>) =>
  (value: unknown): value is T =>
    typeof value === "string" && Object.hasOwn(words, value);

const isUnit = among<LotUnit>({ kgHarvest: 0, bag60kg: 0, head: 0, litre: 0 });
const isBasis = among<Weight["basis"]>({
  total_live: 0,
  sample_average: 0,
  average: 0,
  carcass: 0,
});
const isKind = among<StockLine["kind"]>({
  opening: 0,
  production: 0,
  purchase: 0,
  consumption: 0,
  loss: 0,
  exit: 0,
  transfer: 0,
  adjustment: 0,
  reservation: 0,
  release: 0,
  delivery: 0,
  processing: 0,
  eligible: 0,
});
const isDirection = among<StockLine["direction"]>({ in: 0, out: 0, hold: 0, release: 0, none: 0 });
const isReason = among<NonNullable<StockLine["reason"]>>({
  wrong_unit: 0,
  wrong_quantity: 0,
  wrong_date: 0,
  wrong_destination: 0,
  wrong_value: 0,
  wrong_text: 0,
  missing_data: 0,
  duplicate: 0,
  mismatch: 0,
  privacy: 0,
  buyer_withdrew: 0,
  other: 0,
});
const isKnown = (value: unknown) => value === null || isQuantity(value);
const isExtra = (value: unknown) => value === undefined || isText(value);

const isWeight = (value: unknown): value is Weight =>
  isRecord(value) && isBasis(value.basis) && isQuantity(value.kg) && isDay(value.weighedOn);

function isDefinition(value: unknown): value is Definition {
  if (!isRecord(value)) return false;
  if (value.product === "milk") return value.unit === "litre";
  if (value.product === "coffee")
    return (
      (value.unit === "kgHarvest" || value.unit === "bag60kg") &&
      [value.plot, value.crop, value.quality].every(isExtra)
    );
  return (
    value.product === "beef" &&
    value.unit === "head" &&
    isText(value.category) &&
    (value.eligibleHeads === null || isWhole(value.eligibleHeads, 0)) &&
    (value.weight === null || isWeight(value.weight))
  );
}

export const isLot = (value: unknown): value is Lot =>
  isRecord(value) &&
  isId(value.id) &&
  isWhole(value.version, 1) &&
  isText(value.label) &&
  isDefinition(value.definition) &&
  (value.opening === null ||
    (isRecord(value.opening) &&
      isDay(value.opening.day) &&
      isQuantity(value.opening.quantity) &&
      value.opening.unit === value.definition.unit)) &&
  isKnown(value.physical) &&
  isQuantity(value.reserved) &&
  isKnown(value.free) &&
  isKnown(value.availableToSell) &&
  isInstant(value.asOf) &&
  isExtra(value.market) &&
  (value.weighedHeads === undefined || isWhole(value.weighedHeads, 1));

const isLine = (value: unknown): value is StockLine =>
  isRecord(value) &&
  isId(value.id) &&
  isId(value.originId) &&
  isDay(value.day) &&
  isKind(value.kind) &&
  isDirection(value.direction) &&
  isQuantity(value.quantity) &&
  isUnit(value.unit) &&
  (value.reason === null || isReason(value.reason)) &&
  isKnown(value.physicalAfter) &&
  isQuantity(value.reservedAfter) &&
  (value.eligibleBefore === undefined ||
    value.eligibleBefore === null ||
    isWhole(value.eligibleBefore, 0)) &&
  (value.eligibleAfter === undefined || isWhole(value.eligibleAfter, 0)) &&
  (value.otherLot === undefined ||
    (isRecord(value.otherLot) && isId(value.otherLot.id) && isText(value.otherLot.label)));

const pageOf =
  <T>(accepts: (value: unknown) => value is T) =>
  (value: unknown): value is Page<T> =>
    isRecord(value) &&
    Array.isArray(value.items) &&
    value.items.every(accepts) &&
    (value.nextCursor === null || isText(value.nextCursor));

// Pedidos

export const searchLots = (farm: Pick<Farm, "post">, limit: number, cursor?: string) =>
  farm.post("/api/lots/search", { limit, ...(cursor && { cursor }) }, pageOf(isLot));

export const readLot = (farm: Pick<Farm, "get">, id: string) =>
  farm.get(`/api/lots/${id}`, (value): value is Lot => isLot(value) && value.id === id);

export const readHistory = (farm: Pick<Farm, "post">, id: string, limit: number, cursor?: string) =>
  farm.post(
    `/api/lots/${id}/history`,
    { from: firstDay, to: lastDay, limit, ...(cursor && { cursor }) },
    pageOf(isLine),
  );

export const addLot = (farm: Pick<Farm, "post">, input: Schemas["LotInput"], key: string) =>
  farm.post("/api/lots", input, isReceipt, key);

export type Move<C = Schemas["StockCorrection"]> = C extends unknown
  ? Omit<C, "expectedVersion">
  : never;
/** Muda o lote direto pela gestão. Vale só para a versão que a pessoa estava vendo. */
export const moveLot = (
  farm: Pick<Farm, "post">,
  { id, version }: Pick<Lot, "id" | "version">,
  move: Move,
  key: string,
) => farm.post(`/api/lots/${id}/moves`, { expectedVersion: version, ...move }, isReceipt, key);

/** Informa o saldo que faltava. */
export const openBalance = (farm: Pick<Farm, "post">, lot: Lot, opening: Opening, key: string) =>
  moveLot(farm, lot, { kind: "opening", opening }, key);

// Listas com “Mostrar mais”

type Step = "refresh" | "more";
export type Pages<T> =
  | { state: "loading" }
  | { state: "failed"; problem: Problem }
  | {
      state: "ready";
      items: T[];
      next: string | null;
      readAt: number;
      busy: Step | null;
      failed: { what: Step; problem: Problem } | null;
    };

const pageSize = 20;
const mostPerAsk = 50;

/**
 * Lista em partes. Atualizar traz de novo tudo o que já estava à vista, para ninguém perder o lugar.
 * Resposta que falha não apaga a última lista válida, salvo por perda de acesso.
 */
export function createPages<T extends { id: string }>(
  ask: (limit: number, cursor?: string) => Promise<Page<T>>,
) {
  const pages = createStore<Pages<T>>({ state: "loading" });

  async function collect(count: number, cursor: string | null) {
    const items: T[] = [];
    let next = cursor;
    let left = count;
    do {
      const limit = Math.min(left, mostPerAsk);
      const page = await (next ? ask(limit, next) : ask(limit));
      items.push(...page.items);
      next = page.nextCursor;
      left -= limit;
    } while (next && left > 0);
    return { items, next };
  }

  async function run(what: Step) {
    const before = pages.read();
    const ready = before.state === "ready" ? before : null;
    if (ready?.busy || (what === "more" && !ready?.next)) return;
    pages.put(ready ? { ...ready, busy: what, failed: null } : { state: "loading" });
    const more = what === "more" && ready ? ready : null;
    const found = await collect(
      more ? pageSize : Math.max(pageSize, ready?.items.length ?? 0),
      more?.next ?? null,
    ).catch(problemOf);
    if (typeof found === "string") {
      pages.put(
        ready && found !== "FORBIDDEN"
          ? { ...ready, failed: { what, problem: found } }
          : { state: "failed", problem: found },
      );
      return;
    }
    const items = new Map([...(more?.items ?? []), ...found.items].map((item) => [item.id, item]));
    pages.put({
      state: "ready",
      items: [...items.values()],
      next: found.next,
      readAt: more?.readAt ?? Date.now(),
      busy: null,
      failed: null,
    });
  }

  return {
    read: pages.read,
    subscribe: pages.subscribe,
    load: () => run("refresh"),
    loadMore: () => run("more"),
  };
}
export type PagesControl<T extends { id: string }> = ReturnType<typeof createPages<T>>;

// O que a pessoa escreve

/** O erro de cada campo, como a função que o escreve: ele fica na tela enquanto o idioma muda. */
export type Wrong<F extends string> = Partial<Record<F, Say>>;

export const wrongText = (typed: string, limit: number): Say | undefined => {
  const text = typed.trim();
  const count = countPoints(text);
  if (count > limit) return () => words().tooLong(String(limit), amount(String(count)));
  // O servidor recusa o caractere nulo e a metade solta de um emoji.
  if (/[\0\p{Cs}]/u.test(text)) return () => words().badSymbol;
  return undefined;
};

/** `of` diz qual dia falta escolher: o da contagem, o da venda… */
export function wrongDay(
  day: string,
  of: keyof ReturnType<typeof words>["pick"],
  today: string,
): Say | undefined {
  if (!day) return () => words().pick[of];
  if (!isDay(day)) return () => words().noSuchDay;
  if (day < firstDay) return () => words().checkYear;
  if (day > today) return () => words().notYet;
  return undefined;
}

export type Count = { quantity: string; day: string };

/** Lê a contagem de um lote. Zero contado é um saldo conhecido. Vazio não é zero. */
export function readCount(
  typed: Count,
  { unit, eligible = null }: { unit: LotUnit; eligible?: number | null },
  today = dayKey(),
): { opening: Opening } | { wrong: Wrong<keyof Count> } {
  const quantity = readNumber(typed.quantity, unit === "head" ? 0 : 3);
  const day = wrongDay(typed.day, "count", today);
  let wrong: Say | undefined;
  if (!typed.quantity.trim()) wrong = () => words().count.none;
  else if (quantity === null)
    wrong = () =>
      unit === "head" ? words().count.whole : words().count.onlyNumber(countedIn()[unit]);
  else if (eligible !== null && eligible > Number(quantity))
    wrong = () => words().count.underSale(measure(String(eligible), unit));
  if (quantity === null || wrong || day)
    return { wrong: { ...(wrong && { quantity: wrong }), ...(day && { day }) } };
  return { opening: { day: typed.day, quantity, unit } };
}
/** Em que cada lote é contado, para perguntar quanto há. */
export const countedIn = (): Record<LotUnit, string> => words().countedIn;

/** O formulário de abrir lote, como está na tela. Trocar a atividade não apaga nada daqui. */
export type Draft = {
  activity: Activity | null;
  label: string;
  stage: "kgHarvest" | "bag60kg" | null;
  plot: string;
  crop: string;
  quality: string;
  market: string;
  /** A praça do leite tem campo próprio: a do café não vira a do tanque quando a atividade muda. */
  dairyMarket: string;
  category: string;
  eligible: string;
  basis: Weight["basis"] | "";
  kg: string;
  weighedOn: string;
  when: "now" | "later";
  /** Uma quantidade por unidade: 40 litros não viram 40 cabeças quando a atividade muda. */
  quantity: Partial<Record<LotUnit, string>>;
  day: string;
};
export const blank: Draft = {
  activity: null,
  label: "",
  stage: null,
  plot: "",
  crop: "",
  quality: "",
  market: "",
  dairyMarket: "",
  category: "",
  eligible: "",
  basis: "",
  kg: "",
  weighedOn: "",
  when: "later",
  quantity: {},
  day: "",
};

/** Unidade do lote que está sendo aberto. Café ainda sem escolha não tem unidade. */
export function unitOf({ activity, stage }: Pick<Draft, "activity" | "stage">): LotUnit | null {
  if (activity === "milk") return "litre";
  if (activity === "beef") return "head";
  return activity && stage;
}

export const limits = {
  label: 60,
  plot: 60,
  crop: 40,
  quality: 80,
  market: 80,
  dairyMarket: 80,
  category: 60,
};

/** Lê o formulário inteiro. Com qualquer erro, nada é enviado. */
export function readDraft(
  draft: Draft,
  today = dayKey(),
): { input: Schemas["LotInput"] } | { wrong: Wrong<keyof Draft> } {
  const { activity, stage } = draft;
  const wrong: Wrong<keyof Draft> = {};
  const note = (field: keyof Draft, error: Say | undefined) => {
    if (error) wrong[field] = error;
  };
  if (!activity) wrong.activity = () => words().draft.activity;
  note(
    "label",
    draft.label.trim() ? wrongText(draft.label, limits.label) : () => words().draft.label,
  );

  let definition: Definition | null = null;
  let eligible: number | null = null;
  const extra = (
    field: "plot" | "crop" | "quality" | "market",
    from: typeof field | "dairyMarket" = field,
  ) => {
    note(from, wrongText(draft[from], limits[from]));
    const text = draft[from].trim();
    return text ? { [field]: text } : {};
  };
  if (activity === "milk") definition = { product: "milk", unit: "litre" };
  if (activity === "coffee") {
    if (!stage) wrong.stage = () => words().draft.stage;
    const extras = { ...extra("plot"), ...extra("crop"), ...extra("quality") };
    if (stage) definition = { product: "coffee", unit: stage, ...extras };
  }
  if (activity === "beef") {
    note(
      "category",
      draft.category.trim()
        ? wrongText(draft.category, limits.category)
        : () => words().draft.category,
    );
    const heads = readNumber(draft.eligible, 0);
    if (heads !== null) eligible = Number(heads);
    else if (draft.eligible.trim()) wrong.eligible = () => words().draft.eligible;
    let weight: Weight | null = null;
    if (draft.basis) {
      const kg = readNumber(draft.kg, 3);
      if (kg === null || kg === "0") wrong.kg = () => words().draft.kg;
      note("weighedOn", wrongDay(draft.weighedOn, "weighing", today));
      if (kg) weight = { basis: draft.basis, kg, weighedOn: draft.weighedOn };
    }
    const category = draft.category.trim();
    definition = { product: "beef", unit: "head", category, eligibleHeads: eligible, weight };
  }
  const market = activity ? extra("market", activity === "milk" ? "dairyMarket" : "market") : {};

  const unit = unitOf(draft);
  let opening: Opening | null = null;
  if (unit && draft.when === "now") {
    const typed = { quantity: draft.quantity[unit] ?? "", day: draft.day };
    const count = readCount(typed, { unit, eligible }, today);
    if ("opening" in count) opening = count.opening;
    else Object.assign(wrong, count.wrong);
  }
  if (!definition || Object.keys(wrong).length > 0) return { wrong };
  const label = draft.label.trim();
  return { input: { label, definition, ...market, ...(opening && { opening }) } };
}

/**
 * Onde apontar FUTURE_DAY, que não diz qual dia foi recusado. O mais adiante dos enviados com certeza
 * é um deles. Se o outro também for, a próxima resposta aponta para ele.
 */
export function latestDays({ definition, opening }: Schemas["LotInput"]) {
  const weight = definition.product === "beef" ? definition.weight : null;
  const sent = [
    ["day", opening?.day ?? ""],
    ["weighedOn", weight?.weighedOn ?? ""],
  ] as const;
  const last = sent
    .map(([, day]) => day)
    .sort()
    .at(-1);
  return sent.filter(([, day]) => day && day === last).map(([field]) => field);
}

// Palavras

const order: Record<Activity, true> = { coffee: true, beef: true, milk: true };
/** As três atividades, na ordem dos desenhos. */
export const fronts = Object.keys(order) as Activity[];
export const isActivity = (value: unknown): value is Activity =>
  typeof value === "string" && Object.hasOwn(order, value);
export const activities = (): Record<Activity, string> => words().activities;

/** “Café beneficiado”, “Gado · garrotes” ou “Leite”. A categoria é texto da pessoa. */
export function sortOf({ definition }: Lot): string {
  const t = words();
  if (definition.product === "milk") return t.activities.milk;
  if (definition.product === "beef") return t.cattleOf(definition.category);
  return definition.unit === "bag60kg" ? t.green : t.processing;
}

/** Quantas cabeças podem ser vendidas, na conta do servidor. Sem elegíveis, não mostrar zero. */
export const headsToSell = ({ definition, availableToSell }: Lot) =>
  definition.product === "beef" && definition.eligibleHeads !== null ? availableToSell : null;

/** “240 kg por cabeça, na média”. */
export const weigh = ({ kg, basis }: Weight) => words().weigh[basis](measure(kg, "kgHarvest"));

/** “antes 8 cabeças, agora 6 cabeças”. Antes pode não haver número nenhum. */
function tellEligible({ eligibleBefore = null, eligibleAfter }: StockLine) {
  if (eligibleAfter === undefined) return null;
  const now = measure(String(eligibleAfter), "head");
  if (eligibleBefore === null) return words().eligible(now);
  return words().eligibleFrom(measure(String(eligibleBefore), "head"), now);
}

/** O que só algumas linhas trazem: a outra ponta, com o nome dado pela pessoa, e as cabeças para vender. */
export function tellRest(line: StockLine): string[] {
  const { kind, direction, otherLot } = line;
  const t = words();
  const eligible = kind === "eligible" ? null : tellEligible(line);
  return [
    ...(otherLot ? [direction === "in" ? t.from(otherLot.label) : t.to(otherLot.label)] : []),
    ...(eligible ? [`${eligible}.`] : []),
  ];
}

/** Uma linha do histórico em palavras: o que foi, quanto e como o lote ficou. */
export function tell(line: StockLine) {
  const { kind, direction, quantity, unit } = line;
  const t = words();
  const much = measure(quantity, unit);
  const signed = direction === "in" || direction === "out" ? t[direction](much) : much;
  const eligible = kind === "eligible" && tellEligible(line);
  return {
    what: eligible || `${t.kinds[kind]}: ${kind === "opening" ? much : signed}`,
    why: line.reason && t.reasons[line.reason],
    after:
      line.physicalAfter === null
        ? t.noBalance
        : t.after(measure(line.physicalAfter, unit), measure(line.reservedAfter, unit)),
  };
}

/** Número e unidade separados, para o número poder ser grande: “100” e “sacas de 60 kg”. */
export function split(quantity: string, unit: AnyUnit): [number: string, unit: string] {
  const number = amount(quantity);
  return [number, measure(quantity, unit).slice(number.length + 1)];
}
